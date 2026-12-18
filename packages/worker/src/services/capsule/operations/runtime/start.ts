import { CapsuleOperationType, CapsuleSshAccessCommandName, TargetType } from '@qiln/core/server'
import { observeMutation } from './policy'
import { CapsuleOperationStepRunner, type CapsuleOperationOutcome } from '../shared'
import { capsuleInstanceName } from '../../resource/identity'
import { gpuDevices } from '../../placement'
import type { RuntimeExecutor, RuntimeExecutorDependencies, RuntimeFailureDisposition } from './types'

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
        const instances = incus.project(project.getNamespace(input.ownerId)).instances
        const instanceName = capsuleInstanceName(input.capsuleId)
        const observe = () => observer.observe(input.ownerId, input.capsuleId)
        if (input.gpus.length > 0) {
          phase = 'patch_devices'
          const patched = await observeMutation(
            'patch_devices',
            () => instances.patchDevices(instanceName, gpuDevices(input.gpus)),
            observe,
          )
          if (!patched.ok) {
            disposition = 'previous_confirmed'
            throw patched.error
          }
        }
        phase = StartStep.START_RUNTIME
        const started = await observeMutation('start', () => instances.start(instanceName), observe)
        if (!started.ok) {
          disposition = 'previous_confirmed'
          throw started.error
        }
        stateEvents.publishChanged(input.ownerId, await repository.online(operationId, started.runtimeIp))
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

  private publishFailure(result: CapsuleOperationOutcome): void {
    this.dependencies.operationEvents.publishChanged(result.operation)
    this.dependencies.stateEvents.publishChanged(result.operation.ownerId, result.capsule)
  }
}
