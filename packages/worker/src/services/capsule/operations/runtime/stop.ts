import {
  CapsuleOperationType,
  CapsuleSshAccessCommandName,
  SshAccessBlockReason,
  TargetType,
} from '@qiln/core/server'
import { IncusError } from '../../../../errors'
import { capsuleInstanceName } from '../../resource/identity'
import { CapsuleOperationStepRunner, type CapsuleOperationOutcome } from '../shared'
import { observeMutation } from './policy'
import type { RuntimeExecutor, RuntimeExecutorDependencies, RuntimeFailureDisposition } from './types'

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
        if (
          result.access.capsuleId !== input.capsuleId ||
          result.access.state !== 'blocked' ||
          result.access.blockReason !== SshAccessBlockReason.CAPSULE_STOP ||
          result.revocation?.relayClosureConfirmed !== true
        ) {
          throw new IncusError('SSH policy did not confirm blocked capsule access and relay closure.', 'CONFLICT', {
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
        const instances = incus.project(project.getNamespace(input.ownerId)).instances
        const stopped = await observeMutation(
          'stop',
          () => instances.stop(capsuleInstanceName(input.capsuleId)),
          () => observer.observe(input.ownerId, input.capsuleId),
        )
        if (!stopped.ok) {
          disposition = 'previous_confirmed'
          confirmedRuntimeIp = stopped.runtimeIp
          throw stopped.error
        }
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

  private publish(result: CapsuleOperationOutcome): void {
    this.dependencies.operationEvents.publishChanged(result.operation)
    this.dependencies.stateEvents.publishChanged(result.operation.ownerId, result.capsule)
  }
}
