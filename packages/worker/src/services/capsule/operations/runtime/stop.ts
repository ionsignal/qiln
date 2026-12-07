import {
  CapsuleOperationType,
  CapsuleSshAccessCommandName,
  SshAccessBlockReason,
  TargetType,
} from '@qiln/core/server'
import { IncusError } from '../../../../errors'
import { normalizeFailureDetails } from '../../failures'
import { capsuleInstanceName } from '../../resource/identity'
import { CapsuleOperationStepRunner } from '../shared'
import type { RuntimeExecutor, RuntimeExecutorDependencies, RuntimeFailureDisposition, RuntimeTransition } from './types'

const StopStep = {
  REVOKE_SSH: 'revoke_ssh',
  WITHDRAW_PREVIEWS: 'withdraw_previews',
  STOP_RUNTIME: 'stop_runtime',
} as const

type StopStep = (typeof StopStep)[keyof typeof StopStep]

export class StopExecutor implements RuntimeExecutor {
  private readonly stepRunner: CapsuleOperationStepRunner

  constructor(private readonly dependencies: RuntimeExecutorDependencies<'stop'>) {
    this.stepRunner = new CapsuleOperationStepRunner(dependencies.steps)
  }

  public async execute(operationId: string): Promise<void> {
    const { repository, observer, previews, incus, project, channel, operationEvents } = this.dependencies
    let phase = 'load_execution_input'
    let disposition: RuntimeFailureDisposition = 'pre_provider'
    let confirmedRuntimeIp: string | null | undefined
    let completed = false

    try {
      const input = await repository.load(operationId)

      phase = 'claim_operation'
      operationEvents.publishChanged((await repository.claim(operationId)).operation)

      const runStep = <TResult>(stepKey: StopStep, action: () => Promise<TResult>): Promise<TResult> => {
        phase = stepKey
        return this.stepRunner.run(
          {
            operationId: input.operationId,
            capsuleId: input.capsuleId,
            ownerId: input.ownerId,
            stepKey,
            metadata: {},
            failureContext: {
              operationType: CapsuleOperationType.STOP,
              action: stepKey,
            },
          },
          action,
        )
      }

      await runStep(StopStep.REVOKE_SSH, async () => {
        const result = await channel.command(CapsuleSshAccessCommandName.ACCESS_REVOKE, {
          target: {
            type: TargetType.OWNER,
            id: input.ownerId,
          },
          capsuleId: input.capsuleId,
          reason: SshAccessBlockReason.CAPSULE_STOP,
        })
        if (!result.revocation?.relayClosureConfirmed) {
          throw new IncusError('Host SSH policy did not confirm capsule relay closure.', 'CONFLICT', {
            operationId,
            capsuleId: input.capsuleId,
          })
        }
      })

      await runStep(StopStep.WITHDRAW_PREVIEWS, () => previews.withdraw(input.ownerId, input.capsuleId))

      phase = 'commit_provider_intent'
      await repository.intent(operationId)
      disposition = 'cleanup_required'

      await runStep(StopStep.STOP_RUNTIME, async () => {
        let providerError: unknown
        try {
          await incus.project(project.getNamespace(input.ownerId)).instances.stop(capsuleInstanceName(input.capsuleId))
        } catch (error: unknown) {
          providerError = error
        }
        const observation = await observer.observe(input.ownerId, input.capsuleId)
        if (observation.kind === 'confirmed' && observation.status === 'offline') {
          return
        }
        if (observation.kind === 'confirmed') {
          disposition = 'previous_confirmed'
          confirmedRuntimeIp = observation.runtimeIp
          throw (
            providerError ??
            new IncusError('Incus did not confirm the capsule offline after the stop request.', 'CONFLICT', {
              operationId,
              capsuleId: input.capsuleId,
              providerStatus: observation.providerStatus,
            })
          )
        }
        throw new IncusError(
          'The capsule runtime state could not be positively confirmed after the stop request.',
          'API_ERROR',
          {
            operationId,
            capsuleId: input.capsuleId,
            observationKind: observation.kind,
            providerError: normalizeFailureDetails(providerError) ?? null,
          },
        )
      })

      phase = 'complete_operation'
      const result = await repository.complete(operationId)
      completed = true
      this.publish(result)
    } catch (error: unknown) {
      if (completed) {
        console.error(`[StopExecutor] Capsule stop '${operationId}' completed, but post-commit handling failed.`, error)
        return
      }
      this.publish(
        await repository.fail({
          operationId,
          error,
          phase,
          disposition,
          ...(confirmedRuntimeIp === undefined ? {} : { runtimeIp: confirmedRuntimeIp }),
        }),
      )
      throw error
    }
  }

  private publish(result: RuntimeTransition): void {
    this.dependencies.operationEvents.publishChanged(result.operation)
    this.dependencies.stateEvents.publishChanged(result.operation.ownerId, result.capsule)
  }
}
