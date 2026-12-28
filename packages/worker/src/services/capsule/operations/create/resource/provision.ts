import { IncusError } from '../../../../../errors'
import { isObservedTerminalProviderFailure } from '../../../../../incus/client/transport/response'
import type {
  CapsuleCreateResourceInput,
  CapsuleCreateBindMountResource,
  CapsuleCreateInstanceResource,
  CapsuleCreatePlannedResource,
  CapsuleCreateProjectResource,
  CapsuleCreateProvisioningFileResource,
  CapsuleCreateVolumeResource,
} from './types'
import type { CapsuleRootfsImagePin, CapsuleTables, CapsuleVolumeSourcePins } from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type { SeedCache, SeedUse } from '../../../../seed'
import type { CapsuleCreateExecutionState } from '../execution/state'
import type { CapsuleCreateOperationContext } from '../types'
import type { CapsuleResourceDriver } from '../../../resource/driver'
import type { CapsuleCreateResourceStore } from './store'

export interface CapsuleCreateProvisionerDependencies<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  resources: CapsuleCreateResourceStore<TDatabase, TTables>
  driver: CapsuleResourceDriver
  seeds: SeedCache<TDatabase, TTables>
}

/**
 * Owns create-specific resource accounting around the injected provider driver.
 */
export class CapsuleCreateProvisioner<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(private readonly dependencies: CapsuleCreateProvisionerDependencies<TDatabase, TTables>) {}

  /**
   * Proves every pinned reconstruction source still exists unchanged before any
   * provider mutation. Shared seeds require their additional publication and
   * retention evidence, not only snapshot creation time.
   */
  public async verifySources(
    rootfs: CapsuleRootfsImagePin,
    volumeSources: CapsuleVolumeSourcePins,
    seed: SeedUse | null,
  ): Promise<void> {
    await this.dependencies.driver.verifyRootfs(rootfs)
    for (const [name, source] of Object.entries(volumeSources)) {
      if (seed && seed.binding.volumeName === name) {
        await this.dependencies.seeds.verify(seed)
      } else {
        await this.dependencies.driver.verifySource(source)
      }
    }
  }

  /**
   * Namespace creation is idempotent at the provider boundary, but a failed
   * response cannot prove whether creation reached Incus. Projects remain
   * retained resources and never enter destructive compensation.
   */
  public async ensureNamespace(
    context: CapsuleCreateOperationContext,
    project: CapsuleCreateProjectResource,
    state: CapsuleCreateExecutionState,
  ): Promise<void> {
    const resource = this.identity(context, project)
    await this.dependencies.resources.begin(resource)
    try {
      await this.dependencies.driver.ensureNamespace(context.ownerId)
      await this.dependencies.resources.adopt(resource)
    } catch (error: unknown) {
      state.providerOwnershipUncertain = true
      await this.recordFailure(resource, state, 'ensure_namespace', error)
      throw error
    }
  }

  /**
   * Bind mounts are adopted external configuration. Recording their adoption
   * performs no provider mutation and creates no deletion obligation.
   */
  public async recordBindMounts(
    context: CapsuleCreateOperationContext,
    bindMounts: readonly CapsuleCreateBindMountResource[],
  ): Promise<void> {
    for (const bindMount of bindMounts) {
      await this.dependencies.resources.adopt(this.identity(context, bindMount))
    }
  }

  /**
   * A volume enters same-process compensation only after provider creation and
   * its durable successful outcome both complete.
   */
  public async createVolumes(
    context: CapsuleCreateOperationContext,
    volumes: readonly CapsuleCreateVolumeResource[],
    state: CapsuleCreateExecutionState,
    seed: SeedUse | null = null,
  ): Promise<void> {
    for (const volume of volumes) {
      if (seed && seed.binding.volumeName === volume.blueprintVolumeName && seed.binding.role !== 'builder') {
        await this.dependencies.seeds.verify(seed)
      } else if (volume.source) {
        await this.dependencies.driver.verifySource(volume.source)
      }
      const resource = this.identity(context, volume)
      const resourceId = await this.dependencies.resources.begin(resource)
      try {
        await this.dependencies.driver.createVolume(context.namespace, volume)
        await this.dependencies.resources.created(resource)
        state.compensation.recordCreatedVolume(resourceId, resource, volume)
      } catch (error: unknown) {
        state.providerOwnershipUncertain = true
        await this.recordFailure(resource, state, 'create_volume', error)
        throw error
      }
    }
  }

  /**
   * The instance enters compensation only after its successful provider
   * creation has also been durably recorded.
   */
  public async createInstance(
    context: CapsuleCreateOperationContext,
    instance: CapsuleCreateInstanceResource,
    state: CapsuleCreateExecutionState,
  ): Promise<void> {
    const resource = this.identity(context, instance)
    const resourceId = await this.dependencies.resources.begin(resource)
    try {
      await this.dependencies.driver.createInstance(context.namespace, instance)
      await this.dependencies.resources.created(resource)
      state.compensation.recordCreatedInstance(resourceId, resource, instance.instanceName)
    } catch (error: unknown) {
      state.providerOwnershipUncertain = true
      await this.recordFailure(resource, state, 'create_instance', error)
      throw error
    }
  }

  /**
   * Personalizes a builder's stopped installation instance. A failed
   * conditional update or readback must not authorize compensation against an
   * instance whose configuration can no longer be proven.
   */
  public async configureInstance(
    context: CapsuleCreateOperationContext,
    initial: CapsuleCreateInstanceResource,
    desired: CapsuleCreateInstanceResource,
    state: CapsuleCreateExecutionState,
  ): Promise<void> {
    if (initial.instanceName !== desired.instanceName) {
      throw new IncusError('Personalization cannot replace the installation instance.', 'CONFLICT')
    }
    try {
      await this.dependencies.driver.configureInstance(context.namespace, initial, desired)
    } catch (error: unknown) {
      state.providerOwnershipUncertain = true
      throw error
    }
  }

  /**
   * Provisioning files are derived resources. Their compensation eligibility is
   * tied to a proven backing resource rather than independent provider
   * deletion. A write that might still be running prevents removal of that
   * backing resource even if its original creation was confirmed.
   */
  public async writeFiles(
    context: CapsuleCreateOperationContext,
    instanceName: string,
    files: readonly CapsuleCreateProvisioningFileResource[],
    state: CapsuleCreateExecutionState,
  ): Promise<void> {
    const instanceResourceId = state.compensation.getCreatedInstanceResourceId()
    if (!instanceResourceId) {
      throw new IncusError(
        'Capsule instance ownership was not durably recorded before provisioning files.',
        'API_ERROR',
        {
          operationId: context.operationId,
          capsuleId: context.capsuleId,
        },
      )
    }
    for (const file of files) {
      const resource = this.identity(context, file)
      const backingResourceId = this.backingResourceId(file, instanceResourceId, state)
      const resourceId = await this.dependencies.resources.begin(resource)
      state.compensation.recordDerivedProvisioningFile({
        resourceId,
        resourceKey: file.resourceKey,
        resource,
        backingResourceId,
      })
      try {
        await this.dependencies.driver.writeProvisioningFile(context.namespace, instanceName, file)
      } catch (error: unknown) {
        if (!isObservedTerminalProviderFailure(error)) {
          state.providerOwnershipUncertain = true
        }
        await this.recordFailure(resource, state, 'write_provisioning_file', error)
        throw error
      }
      await this.dependencies.resources.created(resource)
    }
  }

  private identity(
    context: CapsuleCreateOperationContext,
    resource: CapsuleCreatePlannedResource,
  ): CapsuleCreateResourceInput {
    return {
      operationId: context.operationId,
      capsuleId: context.capsuleId,
      ownerId: context.ownerId,
      resourceType: resource.resourceType,
      resourceKey: resource.resourceKey,
      blueprintVolumeName: resource.blueprintVolumeName,
      cleanupPolicy: resource.cleanupPolicy,
      metadata: resource.metadata,
    }
  }

  private backingResourceId(
    file: CapsuleCreateProvisioningFileResource,
    instanceResourceId: string,
    state: CapsuleCreateExecutionState,
  ): string {
    if (file.target.target === 'instance') {
      return instanceResourceId
    }
    const resourceId = state.compensation.getCreatedVolumeResourceId(file.target.pool, file.target.volumeName)
    if (!resourceId) {
      throw new IncusError(
        'Provisioning file targets a managed volume without durable ownership proof.',
        'VALIDATION_ERROR',
        {
          resourceKey: file.resourceKey,
          pool: file.target.pool,
          volumeName: file.target.volumeName,
        },
      )
    }
    return resourceId
  }

  private async recordFailure(
    resource: CapsuleCreateResourceInput,
    state: CapsuleCreateExecutionState,
    action: string,
    error: unknown,
  ): Promise<void> {
    try {
      await this.dependencies.resources.failed(resource, error, {
        operationId: resource.operationId,
        capsuleId: resource.capsuleId,
        resourceKey: resource.resourceKey,
        phase: state.phase,
        action,
        providerIntentConfirmed: state.providerIntentConfirmed,
        providerOwnershipUncertain: state.providerOwnershipUncertain,
      })
    } catch (persistenceError: unknown) {
      console.error(
        `[CapsuleCreateProvisioner] Failed to persist resource failure for '${resource.resourceKey}'.`,
        persistenceError,
      )
    }
  }
}
