import type { CapsuleDestroyResourcePlan } from '@qiln/core/server'
import { IncusError } from '../../../../../errors'
import {
  bindMountResourceKey,
  capsuleInstanceName,
  capsuleVolumeName,
  instanceResourceKey,
  projectResourceKey,
  volumeResourceKey,
} from '../../../resource/identity'
import {
  parseBindMountResourceMetadata,
  parseInstanceResourceMetadata,
  parseProjectResourceMetadata,
  parseProvisioningFileResourceMetadata,
  parseVolumeResourceMetadata,
} from '../../../resource/metadata'
import type { DestroyProof, DestroyResource } from '../types'

/**
 * These UUID-based identities are the existing supported provider naming
 * contract. Recorded identities must agree; drift never selects a replacement
 * resource for deletion. The pool comes from the capsule's placement pin.
 */
export function capsuleTargets({ capsule, origin, blueprint, placement }: DestroyProof): CapsuleDestroyResourcePlan[] {
  const project = `user-${capsule.ownerId}`
  const base = {
    source: 'capsule' as const,
    originOperationId: origin.id,
    blueprintDigest: blueprint.digest,
    inventoryDigest: capsule.resourceInventoryDigest,
  }
  return [
    {
      target: {
        kind: 'instance',
        provider: 'incus',
        project,
        instanceName: capsuleInstanceName(capsule.id),
      },
      proof: {
        ...base,
        blueprintVolumeName: null,
      },
    },
    ...blueprint.blueprint.provisioning.volumes.flatMap<CapsuleDestroyResourcePlan>(volume =>
      volume.type === 'bind'
        ? []
        : [
            {
              target: {
                kind: 'volume',
                provider: 'incus',
                project,
                pool: placement.pool,
                volumeName: capsuleVolumeName(capsule.id, volume.name),
              },
              proof: {
                ...base,
                blueprintVolumeName: volume.name,
              },
            },
          ],
    ),
  ]
}

/**
 * Missing accounting can be reconstructed from immutable capsule provenance.
 * Contradictory recorded provider identities cannot be ignored.
 *
 * No old status, last-operation reference, or failure field is rewritten.
 * Provisioning files and binds have no independent deletion obligation.
 */
export function verifyResources(
  { capsule, origin, blueprint, placement }: DestroyProof,
  resources: readonly DestroyResource[],
): void {
  const namespace = `user-${capsule.ownerId}`
  const instanceName = capsuleInstanceName(capsule.id)
  for (const resource of resources) {
    if (
      resource.ownerId !== capsule.ownerId ||
      resource.capsuleId !== capsule.id ||
      (resource.createdByOperationId !== null && resource.createdByOperationId !== origin.id) ||
      resource.provider !== 'incus'
    ) {
      throw new IncusError('Recorded resource attribution contradicts capsule deletion provenance.', 'CONFLICT', {
        capsuleId: capsule.id,
        resourceId: resource.id,
      })
    }
    let valid = false
    switch (resource.resourceType) {
      case 'incus_project': {
        const metadata = parseProjectResourceMetadata(resource.metadata)
        valid =
          metadata.namespace === namespace &&
          resource.resourceKey === projectResourceKey(namespace) &&
          resource.cleanupPolicy === 'retain'
        break
      }
      case 'incus_instance': {
        const metadata = parseInstanceResourceMetadata(resource.metadata)
        valid =
          metadata.namespace === namespace &&
          metadata.instanceName === instanceName &&
          resource.resourceKey === instanceResourceKey(namespace, instanceName) &&
          resource.cleanupPolicy === 'delete_with_capsule'
        break
      }
      case 'zfs_volume': {
        const volume = blueprint.blueprint.provisioning.volumes.find(
          candidate => candidate.name === resource.blueprintVolumeName,
        )
        const metadata = parseVolumeResourceMetadata(resource.metadata)
        valid =
          volume !== undefined &&
          volume.type !== 'bind' &&
          metadata.namespace === namespace &&
          metadata.pool === placement.pool &&
          metadata.volumeName === capsuleVolumeName(capsule.id, volume.name) &&
          resource.resourceKey === volumeResourceKey(namespace, metadata.pool, metadata.volumeName) &&
          resource.cleanupPolicy === 'delete_with_capsule'
        break
      }
      case 'bind_mount': {
        const volume = blueprint.blueprint.provisioning.volumes.find(
          candidate => candidate.name === resource.blueprintVolumeName,
        )
        const metadata = parseBindMountResourceMetadata(resource.metadata)
        valid =
          volume?.type === 'bind' &&
          metadata.namespace === namespace &&
          metadata.hostPath === placement.binds[volume.name] &&
          metadata.mountPath === volume.mount_path &&
          resource.resourceKey === bindMountResourceKey(namespace, metadata.hostPath, metadata.mountPath) &&
          resource.cleanupPolicy === 'external'
        break
      }
      case 'provisioning_file': {
        const metadata = parseProvisioningFileResourceMetadata(resource.metadata)
        valid =
          metadata.namespace === namespace &&
          metadata.instanceName === instanceName &&
          resource.cleanupPolicy === 'delete_with_capsule' &&
          (metadata.target === 'instance' ||
            (metadata.pool === placement.pool &&
              blueprint.blueprint.provisioning.volumes.some(
                volume => volume.type !== 'bind' && capsuleVolumeName(capsule.id, volume.name) === metadata.volumeName,
              )))
        break
      }
    }
    if (!valid) {
      throw new IncusError('Recorded resource identity is outside the proven capsule deletion footprint.', 'CONFLICT', {
        capsuleId: capsule.id,
        resourceId: resource.id,
        resourceType: resource.resourceType,
      })
    }
  }
}
