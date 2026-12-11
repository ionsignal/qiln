import {
  CapsuleResourceInventoryDigestSchema,
  digestCanonicalJsonValue,
  isVersionedVolume,
  type CapsuleTables,
} from '@qiln/core/server'
import { IncusError } from '../../../../errors'
import { readPlacement, type CapsulePins } from '../../pins'
import { assertCapsuleResourceInventoryMatches } from '../../resource/inventory'
import {
  bindMountResourceKey,
  capsuleInstanceName,
  instanceResourceKey,
  projectResourceKey,
  volumeResourceKey,
} from '../../resource/identity'
import {
  parseBindMountResourceMetadata,
  parseInstanceResourceMetadata,
  parseProjectResourceMetadata,
  parseVolumeResourceMetadata,
} from '../../resource/metadata'
import type { SnapshotPlan, SnapshotResource, SnapshotVolume } from './types'

export interface SnapshotPlanInput {
  operationId: string
  capsule: CapsuleTables['capsules']['$inferSelect']
  pins: CapsulePins
  resources: readonly CapsuleTables['capsuleResources']['$inferSelect'][]
}

function conflict(operationId: string, message: string): never {
  throw new IncusError(message, 'CONFLICT', {
    operationId,
  })
}

/**
 * Proves the complete capsule inventory and selects only versioned Blueprint
 * volumes without artifact roots or filesystem inspection.
 *
 * Pool and bind paths are proven against the capsule's placement pin, never the
 * live host bindings. Non-versioned volumes and binds remain part of inventory
 * validation, but never become provider snapshot plans or committed snapshot
 * references.
 */
export class VersionedVolumeSnapshotPlanner {
  public create({ operationId, capsule, pins, resources }: SnapshotPlanInput): SnapshotPlan {
    const blueprint = pins.blueprint.blueprint
    const placement = readPlacement(capsule)
    assertCapsuleResourceInventoryMatches(
      CapsuleResourceInventoryDigestSchema.parse(capsule.resourceInventoryDigest),
      resources.map(resource => ({
        provider: resource.provider,
        resourceType: resource.resourceType,
        resourceKey: resource.resourceKey,
        blueprintVolumeName: resource.blueprintVolumeName,
        cleanupPolicy: resource.cleanupPolicy,
        metadata: resource.metadata,
      })),
    )
    for (const resource of resources) {
      const adopted = resource.resourceType === 'incus_project' || resource.resourceType === 'bind_mount'
      if (
        resource.ownerId !== capsule.ownerId ||
        resource.capsuleId !== capsule.id ||
        resource.provider !== 'incus' ||
        resource.status !== (adopted ? 'adopted' : 'created') ||
        resource.failureCode !== null ||
        resource.failureMessage !== null ||
        resource.failureDetails !== null
      ) {
        conflict(operationId, 'Capsule inventory contains foreign, unconfirmed, or contradictory resources.')
      }
    }
    const project = `user-${capsule.ownerId}`
    const instanceName = capsuleInstanceName(capsule.id)
    const projects = resources.filter(resource => resource.resourceType === 'incus_project')
    const instances = resources.filter(resource => resource.resourceType === 'incus_instance')
    if (projects.length !== 1 || instances.length !== 1) {
      conflict(operationId, 'Capsule inventory must identify exactly one project and instance.')
    }
    const projectResource = projects[0]
    const instanceResource = instances[0]
    const projectMetadata = parseProjectResourceMetadata(projectResource.metadata)
    const instanceMetadata = parseInstanceResourceMetadata(instanceResource.metadata)
    if (
      projectMetadata.namespace !== project ||
      projectResource.resourceKey !== projectResourceKey(project) ||
      projectResource.cleanupPolicy !== 'retain' ||
      instanceMetadata.namespace !== project ||
      instanceMetadata.instanceName !== instanceName ||
      instanceResource.resourceKey !== instanceResourceKey(project, instanceName) ||
      instanceResource.cleanupPolicy !== 'delete_with_capsule' ||
      digestCanonicalJsonValue(instanceMetadata.rootfsImagePin) !== digestCanonicalJsonValue(pins.rootfsImagePin)
    ) {
      conflict(operationId, 'Capsule runtime inventory disagrees with its pinned reconstruction identity.')
    }
    const volumeResources = resources.filter(
      resource => resource.resourceType === 'zfs_volume' || resource.resourceType === 'bind_mount',
    )
    if (volumeResources.length !== blueprint.provisioning.volumes.length) {
      conflict(operationId, 'Capsule volume inventory does not exactly cover the pinned Blueprint.')
    }
    const versionedVolumes: SnapshotVolume[] = []
    for (const volume of blueprint.provisioning.volumes) {
      const matches = volumeResources.filter(resource => resource.blueprintVolumeName === volume.name)
      if (matches.length !== 1) {
        conflict(operationId, 'A Blueprint volume does not resolve exactly one capsule resource.')
      }
      const resource = matches[0]
      if (volume.type === 'bind') {
        const metadata = parseBindMountResourceMetadata(resource.metadata)
        if (
          resource.resourceType !== 'bind_mount' ||
          resource.cleanupPolicy !== 'external' ||
          metadata.namespace !== project ||
          metadata.hostPath !== placement.binds[volume.name] ||
          metadata.mountPath !== volume.mount_path ||
          metadata.readonly !== volume.readonly ||
          metadata.shifted !== volume.shifted ||
          resource.resourceKey !== bindMountResourceKey(project, metadata.hostPath, metadata.mountPath)
        ) {
          conflict(operationId, 'Capsule bind configuration disagrees with the pinned Blueprint.')
        }
        continue
      }
      const versioned = isVersionedVolume(volume)
      const metadata = parseVolumeResourceMetadata(resource.metadata)
      if (
        resource.resourceType !== 'zfs_volume' ||
        resource.cleanupPolicy !== 'delete_with_capsule' ||
        metadata.namespace !== project ||
        metadata.pool !== placement.pool ||
        metadata.mountPath !== volume.mount_path ||
        metadata.versioned !== versioned ||
        resource.resourceKey !== volumeResourceKey(project, metadata.pool, metadata.volumeName)
      ) {
        conflict(operationId, 'Capsule managed-volume identity disagrees with the pinned Blueprint.')
      }
      if (!versioned) {
        if (metadata.source !== null) {
          conflict(operationId, 'Non-versioned storage must originate from a fresh empty volume.')
        }
        continue
      }
      versionedVolumes.push({
        blueprintVolumeName: volume.name,
        sourceResourceId: resource.id,
        provider: 'incus',
        kind: 'custom_volume_snapshot',
        project,
        pool: metadata.pool,
        sourceVolume: metadata.volumeName,
        snapshotName: `qiln-${operationId}-${volume.name}`,
      })
    }
    versionedVolumes.sort((left, right) =>
      left.blueprintVolumeName < right.blueprintVolumeName
        ? -1
        : left.blueprintVolumeName > right.blueprintVolumeName
          ? 1
          : 0,
    )
    return {
      project,
      instanceName,
      versionedVolumes,
    }
  }

  /**
   * Compares accepted accounting identities without interpreting progress as
   * committed restoration authority.
   */
  public assertResources(operationId: string, plan: SnapshotPlan, accounting: readonly SnapshotResource[]): void {
    if (accounting.length !== plan.versionedVolumes.length) {
      conflict(operationId, 'Snapshot accounting does not cover exactly the accepted versioned volumes.')
    }
    const seen = new Set<string>()
    for (const resource of accounting) {
      const volume = plan.versionedVolumes.find(
        candidate => candidate.blueprintVolumeName === resource.blueprintVolumeName,
      )
      if (
        !volume ||
        seen.has(resource.blueprintVolumeName) ||
        resource.operationId !== operationId ||
        resource.sourceResourceId !== volume.sourceResourceId ||
        resource.provider !== volume.provider ||
        resource.kind !== volume.kind ||
        resource.project !== volume.project ||
        resource.pool !== volume.pool ||
        resource.sourceVolume !== volume.sourceVolume ||
        resource.snapshotName !== volume.snapshotName
      ) {
        conflict(operationId, 'Snapshot accounting contains contradictory provider identities.')
      }
      seen.add(resource.blueprintVolumeName)
    }
  }
}
