import type { CapsuleCreatePhase } from './phases'
import type { CapsuleCreateResourceInput, CapsuleCreateVolumeResource } from '../resource/types'

export interface CapsuleCreateVolumeCompensationTarget {
  kind: 'volume'
  resourceId: string
  resourceKey: string
  resource: CapsuleCreateResourceInput
  pool: string
  volumeName: string
}

export interface CapsuleCreateInstanceCompensationTarget {
  kind: 'instance'
  resourceId: string
  resourceKey: string
  resource: CapsuleCreateResourceInput
  instanceName: string
}

export type CapsuleCreateCompensationTarget =
  | CapsuleCreateVolumeCompensationTarget
  | CapsuleCreateInstanceCompensationTarget

export interface CapsuleCreateDerivedProvisioningFile {
  resourceId: string
  resourceKey: string
  resource: CapsuleCreateResourceInput
  backingResourceId: string
}

function volumeIdentity(pool: string, volumeName: string): string {
  return `${pool}\u0000${volumeName}`
}

/**
 * Same-process compensation scope containing only capsule-owned resources
 * whose successful provider creation has also been durably recorded.
 *
 * Shared seed artifacts have no representation in this scope.
 */
export class CapsuleCreateCompensationScope {
  private readonly volumes: CapsuleCreateVolumeCompensationTarget[] = []
  private readonly derivedFiles: CapsuleCreateDerivedProvisioningFile[] = []
  private readonly createdVolumeResourceIds = new Map<string, string>()
  private instance: CapsuleCreateInstanceCompensationTarget | null = null

  public recordCreatedVolume(
    resourceId: string,
    resource: CapsuleCreateResourceInput,
    volume: CapsuleCreateVolumeResource,
  ): void {
    this.createdVolumeResourceIds.set(volumeIdentity(volume.pool, volume.volumeName), resourceId)
    this.volumes.push({
      kind: 'volume',
      resourceId,
      resourceKey: volume.resourceKey,
      resource,
      pool: volume.pool,
      volumeName: volume.volumeName,
    })
  }

  public recordCreatedInstance(resourceId: string, resource: CapsuleCreateResourceInput, instanceName: string): void {
    this.instance = {
      kind: 'instance',
      resourceId,
      resourceKey: resource.resourceKey,
      resource,
      instanceName,
    }
  }

  public recordDerivedProvisioningFile(file: CapsuleCreateDerivedProvisioningFile): void {
    this.derivedFiles.push(file)
  }

  public getCreatedInstanceResourceId(): string | null {
    return this.instance?.resourceId ?? null
  }

  public getCreatedVolumeResourceId(pool: string, volumeName: string): string | undefined {
    return this.createdVolumeResourceIds.get(volumeIdentity(pool, volumeName))
  }

  /**
   * Builders create additional volumes after their instance. Reverse creation
   * order alone would attempt to delete attached volumes before the instance.
   */
  public listDirectTargetsInCompensationOrder(): readonly CapsuleCreateCompensationTarget[] {
    const volumes = [...this.volumes].reverse()
    return this.instance ? [this.instance, ...volumes] : volumes
  }

  public listDerivedProvisioningFiles(): readonly CapsuleCreateDerivedProvisioningFile[] {
    return [...this.derivedFiles]
  }
}

/**
 * Ephemeral execution facts for one process-local create attempt.
 *
 * An ambiguous provider mutation, unsettled guest command or unresolved
 * publication prohibits destructive compensation. Publication uncertainty is
 * independent of the capsule's runtime state.
 *
 * This state has no serialization, recovery, replay, or resume behavior.
 * PostgreSQL remains the durable source of truth.
 */
export interface CapsuleCreateExecutionState {
  readonly compensation: CapsuleCreateCompensationScope
  phase: CapsuleCreatePhase
  providerIntentConfirmed: boolean
  providerOwnershipUncertain: boolean
  runtimeUncertain: boolean
  publicationUncertain: boolean
  completionAttempted: boolean
  completionConfirmed: boolean
}
