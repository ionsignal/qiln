import {
  CapsuleOperationType,
  CapsuleSshAccessCommandName,
  SshAccessBlockReason,
  TargetType,
  type CapsuleChannel,
  type CapsuleTables,
} from '@qiln/core/server'
import { IncusError } from '../../../../errors'
import { RecipeStepKey } from '../../../recipe/steps'
import { CapsuleOperationStepRunner } from '../shared'
import { CapsuleCreatePhase } from './execution/phases'
import { CapsuleCreateCompensationScope, type CapsuleCreateExecutionState } from './execution/state'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type { RecipeInstaller, RecipeStepRecorder } from '../../../recipe/installer'
import type { SeedCache, SeedUse } from '../../../seed'
import type { CapsuleOperationOutcome, CapsuleOperationReader, CapsuleOperationStepStore } from '../shared'
import type { CapsuleCreateClassification } from './persistence/classification'
import type { CapsuleCreateCompletion } from './persistence/completion'
import type { CapsuleCreateExecution } from './persistence/execution'
import type { CapsuleCreateCompensation } from './resource/compensate'
import type { CapsuleCreateProvisioner } from './resource/provision'
import type { CapsuleCreateInstallationPlan, CapsuleCreateResourcePlan } from './resource/types'
import type { CapsuleOperationEventPublisher, CapsuleStateEventPublisher } from '../../events'
import type { ProjectService } from '../../../project'
import type { CapsuleCreateCompensationResult, CapsuleCreateOperationContext } from './types'

export interface CapsuleCreateExecutorDependencies<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  execution: CapsuleCreateExecution<TDatabase, TTables>
  completion: CapsuleCreateCompletion<TDatabase, TTables>
  classification: CapsuleCreateClassification<TDatabase, TTables>
  operations: CapsuleOperationReader<TDatabase, TTables>
  steps: CapsuleOperationStepStore<TDatabase, TTables>
  provisioner: CapsuleCreateProvisioner<TDatabase, TTables>
  installer: RecipeInstaller
  seeds: SeedCache<TDatabase, TTables>
  compensator: CapsuleCreateCompensation<TDatabase, TTables>
  project: ProjectService
  channel: CapsuleChannel
  operationEvents: CapsuleOperationEventPublisher
  stateEvents: CapsuleStateEventPublisher
}

interface CreateExecution {
  context: CapsuleCreateOperationContext
  state: CapsuleCreateExecutionState
  failedPhase: CapsuleCreatePhase | null
}

/**
 * Executes one accepted capsule create operation from durable PostgreSQL input.
 *
 * Builders install and publish before personalization. Consumers resolve the
 * exact accepted build before materializing resources. Ordinary creates and
 * forks never execute installation or publication.
 *
 * Every path remains inside the original supervised create operation. Steps
 * provide accounting only and never authorize replay or resumption.
 */
export class CapsuleCreateExecutor<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  private readonly stepRunner: CapsuleOperationStepRunner<TDatabase, TTables>

  constructor(private readonly dependencies: CapsuleCreateExecutorDependencies<TDatabase, TTables>) {
    this.stepRunner = new CapsuleOperationStepRunner<TDatabase, TTables>(dependencies.steps)
  }

  public async execute(operationId: string): Promise<void> {
    const { execution, completion, seeds, provisioner, operationEvents } = this.dependencies
    const state: CapsuleCreateExecutionState = {
      compensation: new CapsuleCreateCompensationScope(),
      phase: CapsuleCreatePhase.CLAIM_OPERATION,
      providerIntentConfirmed: false,
      providerOwnershipUncertain: false,
      runtimeUncertain: false,
      publicationUncertain: false,
      completionAttempted: false,
      completionConfirmed: false,
    }
    let run: CreateExecution | null = null
    try {
      const claimed = await execution.claim(operationId)
      const { input } = claimed
      const context: CapsuleCreateOperationContext = {
        operationId: input.operationId,
        capsuleId: input.capsuleId,
        ownerId: input.ownerId,
        name: input.name,
        namespace: this.dependencies.project.getNamespace(input.ownerId),
      }
      run = { context, state, failedPhase: null }
      operationEvents.publishChanged(claimed.operation)

      const acceptedSeed = input.seed
      if (acceptedSeed && acceptedSeed.binding.role !== 'builder') {
        await this.step(
          run,
          CapsuleCreatePhase.RESOLVE_SEED,
          {
            buildId: acceptedSeed.build.id,
            role: acceptedSeed.binding.role,
          },
          () => seeds.resolve(acceptedSeed),
        )
      }

      await this.step(
        run,
        CapsuleCreatePhase.INITIALIZE_SSH_ACCESS_FENCE,
        { reason: SshAccessBlockReason.CAPSULE_CREATED },
        () => this.initializeAccess(context),
      )

      const materialized = await this.step(
        run,
        CapsuleCreatePhase.MATERIALIZE_RESOURCES,
        {
          blueprintName: input.blueprintPin.name,
          blueprintDigest: input.blueprintPin.digest,
        },
        () => execution.materialize(operationId),
      )
      const { plan } = materialized
      const { seed, rootfsImagePin, volumeSources } = materialized.input

      await this.step(
        run,
        CapsuleCreatePhase.VERIFY_SOURCES,
        {
          provider: rootfsImagePin.provider,
          project: rootfsImagePin.project,
          fingerprint: rootfsImagePin.fingerprint,
          volumeSourceCount: Object.keys(volumeSources).length,
        },
        () => provisioner.verifySources(rootfsImagePin, volumeSources, seed),
      )

      state.phase = CapsuleCreatePhase.COMMIT_PROVIDER_INTENT_FENCE
      await execution.commitProviderIntent(operationId)
      state.providerIntentConfirmed = true

      await this.step(
        run,
        CapsuleCreatePhase.ENSURE_NAMESPACE,
        {
          namespace: context.namespace,
          resourceKey: plan.project.resourceKey,
        },
        () => provisioner.ensureNamespace(context, plan.project, state),
      )

      if (seed?.binding.role === 'builder') {
        if (!plan.installation) {
          throw new IncusError('Seed builder has no installation plan.', 'CONFLICT')
        }
        await this.build(run, seed, plan.installation)
      }

      await this.personalize(run, plan, seed)

      state.completionAttempted = true
      await this.step(
        run,
        CapsuleCreatePhase.COMPLETE_CREATE,
        {
          lifecycleStatus: 'active',
          runtimeStatus: 'offline',
        },
        async () => {
          const completed = await completion.complete(operationId)
          state.completionConfirmed = true
          this.publishTerminalResult(completed)
        },
      )
    } catch (error: unknown) {
      if (state.completionConfirmed) {
        console.error(
          `[CapsuleCreateExecutor] Capsule create '${operationId}' completed, but post-commit accounting failed.`,
          error,
        )
        return
      }
      if (run) {
        await this.fail(run, error)
      }
      throw error
    } finally {
      seeds.notify(operationId)
    }
  }

  private async initializeAccess(context: CapsuleCreateOperationContext): Promise<void> {
    const result = await this.dependencies.channel.command(CapsuleSshAccessCommandName.ACCESS_INITIALIZE, {
      target: {
        type: TargetType.OWNER,
        id: context.ownerId,
      },
      capsuleId: context.capsuleId,
      reason: SshAccessBlockReason.CAPSULE_CREATED,
    })
    if (
      result.access.capsuleId !== context.capsuleId ||
      result.access.state !== 'blocked' ||
      result.access.blockReason !== SshAccessBlockReason.CAPSULE_CREATED
    ) {
      throw new IncusError('SSH authority did not confirm the initial blocked access fence.', 'CONFLICT', {
        operationId: context.operationId,
        capsuleId: context.capsuleId,
      })
    }
  }

  /**
   * The first capsule retains its installed application volume. Publication
   * copies it into independently owned storage before another managed volume,
   * external bind or personalized file is attached.
   */
  private async build(run: CreateExecution, seed: SeedUse, plan: CapsuleCreateInstallationPlan): Promise<void> {
    const { provisioner, installer, seeds } = this.dependencies
    const { context, state } = run
    const { operationId, namespace } = context
    const buildId = seed.build.id
    const record = this.recorder(run, buildId)

    await this.step(
      run,
      CapsuleCreatePhase.CREATE_INSTALLATION_VOLUME,
      { buildId, volumeName: plan.volume.blueprintVolumeName },
      () => provisioner.createVolumes(context, [plan.volume], state),
    )

    await this.step(
      run,
      CapsuleCreatePhase.CREATE_INSTALLATION_INSTANCE,
      { buildId, instanceName: plan.instance.instanceName },
      () => provisioner.createInstance(context, plan.instance, state),
    )

    const installed = await seeds.install(operationId, buildId, installation =>
      installer.install({ namespace, instance: plan.instance, installation }, state, record),
    )

    await record(RecipeStepKey.PUBLISH, async () => {
      state.publicationUncertain = true
      await seeds.publish(operationId, buildId, installed, () => this.notifyWaiters(operationId))
      state.publicationUncertain = false
    })
  }

  /**
   * The final capsule receives its own storage, configuration and files.
   * Installation builders reuse their existing instance and application
   * volume. Consumers create a normal instance without an installation boot.
   */
  private async personalize(
    run: CreateExecution,
    plan: CapsuleCreateResourcePlan,
    seed: SeedUse | null,
  ): Promise<void> {
    const { provisioner, seeds } = this.dependencies
    const { context, state } = run
    const { operationId } = context
    const installation = plan.installation

    if (seed) {
      state.phase = CapsuleCreatePhase.BEGIN_PERSONALIZATION
      await seeds.personalize(operationId, seed.build.id, 'begin')
    }

    await this.step(
      run,
      CapsuleCreatePhase.RECORD_BIND_MOUNTS,
      { count: plan.bindMounts.length },
      () => provisioner.recordBindMounts(context, plan.bindMounts),
    )

    const volumes = installation
      ? plan.volumes.filter(volume => volume.resourceKey !== installation.volume.resourceKey)
      : plan.volumes

    await this.step(
      run,
      CapsuleCreatePhase.CREATE_VOLUMES,
      { count: volumes.length },
      () => provisioner.createVolumes(context, volumes, state, seed),
    )

    if (installation) {
      await this.step(
        run,
        CapsuleCreatePhase.CONFIGURE_INSTANCE,
        { instanceName: plan.instance.instanceName },
        () => provisioner.configureInstance(context, installation.instance, plan.instance, state),
      )
    } else {
      await this.step(
        run,
        CapsuleCreatePhase.CREATE_INSTANCE,
        {
          instanceName: plan.instance.instanceName,
          imageProject: plan.instance.rootfsImagePin.project,
          imageFingerprint: plan.instance.rootfsImagePin.fingerprint,
          resourceKey: plan.instance.resourceKey,
        },
        () => provisioner.createInstance(context, plan.instance, state),
      )
    }

    await this.step(
      run,
      CapsuleCreatePhase.WRITE_PROVISIONING_FILES,
      { count: plan.files.length },
      () => provisioner.writeFiles(context, plan.instance.instanceName, plan.files, state),
    )

    if (seed) {
      state.phase = CapsuleCreatePhase.COMPLETE_PERSONALIZATION
      await seeds.personalize(operationId, seed.build.id, 'complete')
    }
  }

  private async fail({ context, state, failedPhase }: CreateExecution, error: unknown): Promise<void> {
    const { classification, compensator } = this.dependencies
    const providerUncertain = state.providerOwnershipUncertain || state.runtimeUncertain
    let compensation: CapsuleCreateCompensationResult | null = null
    if (
      state.providerIntentConfirmed &&
      !state.completionAttempted &&
      !providerUncertain &&
      !state.publicationUncertain
    ) {
      try {
        compensation = await compensator.compensate(context, state.compensation)
      } catch (compensationError: unknown) {
        console.error(
          `[CapsuleCreateExecutor] Compensation could not be proven for operation '${context.operationId}'.`,
          compensationError,
        )
      }
    }
    const classified = await classification.fail({
      operationId: context.operationId,
      error,
      phase: failedPhase ?? state.phase,
      providerIntentConfirmed: state.providerIntentConfirmed,
      providerOwnershipUncertain: providerUncertain,
      publicationUncertain: state.publicationUncertain,
      completionAttempted: state.completionAttempted,
      compensation,
    })
    if (classified) {
      this.publishTerminalResult(classified)
    }
  }

  private async step<TResult>(
    run: CreateExecution,
    stepKey: CapsuleCreatePhase,
    metadata: Record<string, unknown>,
    action: () => Promise<TResult>,
  ): Promise<TResult> {
    const { context, state } = run
    state.phase = stepKey
    try {
      return await this.stepRunner.run(
        {
          operationId: context.operationId,
          capsuleId: context.capsuleId,
          ownerId: context.ownerId,
          stepKey,
          metadata,
          failureContext: {
            operationType: CapsuleOperationType.CREATE,
            action: 'execute_create_step',
          },
        },
        action,
      )
    } catch (error: unknown) {
      run.failedPhase ??= stepKey
      throw error
    }
  }

  /**
   * Accounts installation phases as ordinary steps of the builder's operation
   * and tells waiting creates after each committed transition.
   */
  private recorder(run: CreateExecution, buildId: string): RecipeStepRecorder {
    const notify = () => this.notifyWaiters(run.context.operationId)
    return async (key, action) => {
      try {
        return await this.step(run, key, { buildId }, async () => {
          await notify()
          return await action()
        })
      } finally {
        await notify()
      }
    }
  }

  /**
   * Publishes progress hints only. It never wakes the waiting executors, and a
   * failure here must not change the installation outcome.
   */
  private async notifyWaiters(operationId: string): Promise<void> {
    const { operations, operationEvents } = this.dependencies
    try {
      for (const waiting of await operations.listWaiting(operationId)) {
        operationEvents.publishProgressChanged(waiting)
      }
    } catch (error: unknown) {
      console.warn(
        `[CapsuleCreateExecutor] Could not notify creates waiting for operation '${operationId}' of its progress.`,
        error,
      )
    }
  }

  private publishTerminalResult(result: CapsuleOperationOutcome): void {
    this.dependencies.operationEvents.publishChanged(result.operation)
    this.dependencies.stateEvents.publishChanged(result.operation.ownerId, result.capsule)
  }
}
