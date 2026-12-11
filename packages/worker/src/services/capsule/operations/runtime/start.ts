import { CapsuleOperationType, CapsuleSshAccessCommandName, TargetType } from '@qiln/core/server'
import { IncusError } from '../../../../errors'
import { normalizeFailureDetails } from '../../failures'
import { gpuDevices } from '../../placement'
import { capsuleInstanceName } from '../../resource/identity'
import { CapsuleOperationStepRunner } from '../shared'
import type { RuntimeExecutor, RuntimeExecutorDependencies, RuntimeFailureDisposition, RuntimeTransition } from './types'

const StartStep = {
  START_RUNTIME: 'start_runtime',
  ENABLE_SSH: 'enable_ssh',
  RESUME_PREVIEWS: 'resume_previews',
} as const

type StartStep = (typeof StartStep)[keyof typeof StartStep]

export class StartExecutor implements RuntimeExecutor {
  private readonly stepRunner: CapsuleOperationStepRunner

  constructor(private readonly dependencies: RuntimeExecutorDependencies<'start'>) {
    this.stepRunner = new CapsuleOperationStepRunner(dependencies.steps)
  }

  public async execute(operationId: string): Promise<void> {
    const { repository, observer, previews, incus, project, channel, operationEvents, stateEvents } = this.dependencies
    let phase = 'load_execution_input'
    let disposition: RuntimeFailureDisposition = 'pre_provider'
    let completed = false

    try {
      const input = await repository.load(operationId)

      phase = 'claim_operation'
      operationEvents.publishChanged((await repository.claim(operationId)).operation)

      const runStep = <TResult>(stepKey: StartStep, action: () => Promise<TResult>): Promise<TResult> => {
        phase = stepKey
        return this.stepRunner.run(
          {
            operationId: input.operationId,
            capsuleId: input.capsuleId,
            ownerId: input.ownerId,
            stepKey,
            metadata: {},
            failureContext: {
              operationType: CapsuleOperationType.START,
              action: stepKey,
            },
          },
          action,
        )
      }

      phase = 'commit_provider_intent'
      await repository.intent(operationId)
      disposition = 'cleanup_required'

      await runStep(StartStep.START_RUNTIME, async () => {
        let providerError: unknown
        try {
          const instances = incus.project(project.getNamespace(input.ownerId)).instances
          const instanceName = capsuleInstanceName(input.capsuleId)
          // The assigned cards replace whatever a previous start attached.
          if (input.gpus.length > 0) {
            await instances.patchDevices(instanceName, gpuDevices(input.gpus))
          }
          await instances.start(instanceName)
        } catch (error: unknown) {
          providerError = error
        }
        const observation = await observer.observe(input.ownerId, input.capsuleId)
        if (observation.kind === 'confirmed' && observation.status === 'online') {
          stateEvents.publishChanged(input.ownerId, await repository.online(operationId, observation.runtimeIp))
          return
        }
        if (observation.kind === 'confirmed') {
          disposition = 'previous_confirmed'
          throw (
            providerError ??
            new IncusError('Incus did not confirm the capsule online after the start request.', 'CONFLICT', {
              operationId,
              capsuleId: input.capsuleId,
              providerStatus: observation.providerStatus,
            })
          )
        }
        throw new IncusError(
          'The capsule runtime state could not be positively confirmed after the start request.',
          'API_ERROR',
          {
            operationId,
            capsuleId: input.capsuleId,
            observationKind: observation.kind,
            providerError: normalizeFailureDetails(providerError) ?? null,
          },
        )
      })

      await runStep(StartStep.ENABLE_SSH, async () => {
        try {
          await channel.command(CapsuleSshAccessCommandName.ACCESS_ENABLE, {
            target: {
              type: TargetType.OWNER,
              id: input.ownerId,
            },
            capsuleId: input.capsuleId,
          })
        } catch (error: unknown) {
          // The access fence defaults to blocked, so a failed enablement must
          // not classify a runtime that is confirmed online as uncertain.
          console.warn(
            `[StartExecutor] Capsule '${input.capsuleId}' started, but SSH access could not be enabled and may remain blocked.`,
            error,
          )
        }
      })

      await runStep(StartStep.RESUME_PREVIEWS, () => previews.resume(input.ownerId, input.capsuleId))

      phase = 'complete_operation'
      const result = await repository.complete(operationId)
      completed = true
      operationEvents.publishChanged(result.operation)
    } catch (error: unknown) {
      if (completed) {
        console.error(`[StartExecutor] Capsule start '${operationId}' completed, but post-commit handling failed.`, error)
        return
      }
      this.publishFailure(await repository.fail({ operationId, error, phase, disposition }))
      throw error
    }
  }

  private publishFailure(result: RuntimeTransition): void {
    this.dependencies.operationEvents.publishChanged(result.operation)
    this.dependencies.stateEvents.publishChanged(result.operation.ownerId, result.capsule)
  }
}
