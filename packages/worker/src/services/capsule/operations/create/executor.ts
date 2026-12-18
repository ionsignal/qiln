import {
  CapsuleOperationType,
  CapsuleSshAccessCommandName,
  SshAccessBlockReason,
  TargetType,
  type CapsuleChannel,
  type CapsuleTables,
} from '@qiln/core/server'
import { IncusError } from '../../../../errors'
import { CapsuleOperationStepRunner } from '../shared'
import { CapsuleCreatePhase } from './execution/phases'
import { CapsuleCreateCompensationScope, type CapsuleCreateExecutionState } from './execution/state'
import { CapsuleCreateStepKey } from './execution/steps'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type { SeedCache, SeedUse } from '../../../seed'
import type { CapsuleOperationOutcome, CapsuleOperationStepStore } from '../shared'
import type { CapsuleCreateRecipeInstaller } from './execution/recipe'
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
  steps: CapsuleOperationStepStore<TDatabase, TTables>
  provisioner: CapsuleCreateProvisioner<TDatabase, TTables>
  installer: CapsuleCreateRecipeInstaller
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
      run = { context, state }
      operationEvents.publishChanged(claimed.operation)

      const acceptedSeed = input.seed
      if (acceptedSeed && acceptedSeed.binding.role !== 'builder') {
        await this.step(
          run,
          CapsuleCreateStepKey.RESOLVE_SEED,
          {
            buildId: acceptedSeed.build.id,
            role: acceptedSeed.binding.role,
          },
          () => seeds.resolve(acceptedSeed),
        )
      }

      await this.step(
        run,
        CapsuleCreateStepKey.INITIALIZE_SSH_ACCESS_FENCE,
        { reason: SshAccessBlockReason.CAPSULE_CREATED },
        () => this.initializeAccess(context),
      )

      const materialized = await this.step(
        run,
        CapsuleCreateStepKey.MATERIALIZE_RESOURCES,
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
        CapsuleCreateStepKey.VERIFY_SOURCES,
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
        CapsuleCreateStepKey.ENSURE_NAMESPACE,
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
        CapsuleCreateStepKey.COMPLETE_CREATE,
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
      // An unsuccessful claim cannot prove that this invocation owns the
      // executor. Startup abandonment classifies any accepted work left behind.
      if (run) {
        await this.fail(run, error)
      }
      throw error
    } finally {
      // Publication normally wakes consumers immediately. This also releases
      // waiters after failure or an unsuccessful terminal accounting write.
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

    await this.step(
      run,
      CapsuleCreateStepKey.CREATE_INSTALLATION_VOLUME,
      { buildId, volumeName: plan.volume.blueprintVolumeName },
      () => provisioner.createVolumes(context, [plan.volume], state),
    )

    await this.step(
      run,
      CapsuleCreateStepKey.CREATE_INSTALLATION_INSTANCE,
      { buildId, instanceName: plan.instance.instanceName },
      () => provisioner.createInstance(context, plan.instance, state),
    )

    const installed = await this.step(
      run,
      CapsuleCreateStepKey.INSTALL_RECIPE,
      {
        buildId,
        buildDigest: seed.build.digest,
        recipeDigest: seed.build.identity.recipeDigest,
      },
      () =>
        seeds.install(operationId, buildId, installation =>
          installer.install({ namespace, instance: plan.instance, installation }, state),
        ),
    )

    await this.step(
      run,
      CapsuleCreateStepKey.PUBLISH_SEED,
      { buildId, buildDigest: installed.digest },
      async () => {
        // Set before publication begins. An acknowledgement failure may hide
        // committed provider intent or an already published shared artifact.
        state.publicationUncertain = true
        await seeds.publish(operationId, buildId, installed)
        state.publicationUncertain = false
      },
    )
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
    const { provisioner, installer, seeds } = this.dependencies
    const { context, state } = run
    const { operationId, namespace } = context
    const installation = plan.installation

    if (seed) {
      state.phase = CapsuleCreatePhase.BEGIN_PERSONALIZATION
      await seeds.personalize(operationId, seed.build.id, 'begin')
    }

    await this.step(
      run,
      CapsuleCreateStepKey.RECORD_BIND_MOUNTS,
      { count: plan.bindMounts.length },
      () => provisioner.recordBindMounts(context, plan.bindMounts),
    )

    const volumes = installation
      ? plan.volumes.filter(volume => volume.resourceKey !== installation.volume.resourceKey)
      : plan.volumes

    await this.step(
      run,
      CapsuleCreateStepKey.CREATE_VOLUMES,
      { count: volumes.length },
      () => provisioner.createVolumes(context, volumes, state, seed),
    )

    if (installation) {
      await this.step(
        run,
        CapsuleCreateStepKey.CONFIGURE_INSTANCE,
        { instanceName: plan.instance.instanceName },
        () => installer.personalize(namespace, installation.instance, plan.instance, state),
      )
    } else {
      await this.step(
        run,
        CapsuleCreateStepKey.CREATE_INSTANCE,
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
      CapsuleCreateStepKey.WRITE_PROVISIONING_FILES,
      { count: plan.files.length },
      () => provisioner.writeFiles(context, plan.instance.instanceName, plan.files, state),
    )

    if (seed) {
      state.phase = CapsuleCreatePhase.COMPLETE_PERSONALIZATION
      await seeds.personalize(operationId, seed.build.id, 'complete')
    }
  }

  private async fail({ context, state }: CreateExecution, error: unknown): Promise<void> {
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
      phase: state.phase,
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

  private step<TResult>(
    { context, state }: CreateExecution,
    stepKey: CapsuleCreateStepKey,
    metadata: Record<string, unknown>,
    action: () => Promise<TResult>,
  ): Promise<TResult> {
    state.phase = stepKey
    return this.stepRunner.run(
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
  }

  private publishTerminalResult(result: CapsuleOperationOutcome): void {
    this.dependencies.operationEvents.publishChanged(result.operation)
    this.dependencies.stateEvents.publishChanged(result.operation.ownerId, result.capsule)
  }
}
