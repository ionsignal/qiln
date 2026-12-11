import { isManagedVolume, isVersionedVolume, type CapsuleDestroyResourcePlan } from '@qiln/core/server'
import { IncusError } from '../../../../../errors'
import { capsuleVolumeName } from '../../../resource/identity'
import type {
  DestroyOperation,
  DestroyProof,
  DestroyResource,
  DestroySnapshot,
  DestroySnapshotReference,
  DestroySnapshotResource,
} from '../types'

export interface SnapshotProofInput {
  proof: DestroyProof
  operations: readonly DestroyOperation[]
  snapshots: readonly DestroySnapshot[]
  resources: readonly DestroySnapshotResource[]
  references: readonly DestroySnapshotReference[]
  capsuleResources: readonly DestroyResource[]
}

function conflict(message: string, details: Record<string, unknown>): never {
  throw new IncusError(message, 'CONFLICT', details)
}

/**
 * Every versioned volume of every Create Snapshot operation has an accepted
 * resource identity, whether or not the snapshot committed. Committed
 * references must agree with it. The current planner never invents a
 * historical snapshot name.
 */
export function snapshotTargets({
  proof,
  operations,
  snapshots,
  resources,
  references,
  capsuleResources,
}: SnapshotProofInput): CapsuleDestroyResourcePlan[] {
  const { capsule, blueprint, placement } = proof
  const project = `user-${capsule.ownerId}`
  const volumes = blueprint.blueprint.provisioning.volumes.filter(isManagedVolume).filter(isVersionedVolume)
  const targets: CapsuleDestroyResourcePlan[] = []
  let referenceCount = 0
  for (const operation of operations) {
    if (operation.type !== 'snapshot_create') {
      continue
    }
    const snapshot = snapshots.find(candidate => candidate.createdByOperationId === operation.id)
    for (const volume of volumes) {
      const resource = resources.find(
        candidate => candidate.operationId === operation.id && candidate.blueprintVolumeName === volume.name,
      )
      const source = resource && capsuleResources.find(candidate => candidate.id === resource.sourceResourceId)
      if (
        !resource ||
        !source ||
        resource.provider !== 'incus' ||
        resource.kind !== 'custom_volume_snapshot' ||
        resource.project !== project ||
        resource.pool !== placement.pool ||
        resource.sourceVolume !== capsuleVolumeName(capsule.id, volume.name) ||
        source.resourceType !== 'zfs_volume' ||
        source.blueprintVolumeName !== volume.name
      ) {
        conflict('Snapshot deletion identity is outside its proven managed volume.', {
          operationId: operation.id,
          blueprintVolumeName: volume.name,
        })
      }
      if (snapshot) {
        const reference = references.find(
          candidate => candidate.snapshotId === snapshot.id && candidate.blueprintVolumeName === volume.name,
        )
        if (
          !reference ||
          reference.createResourceId !== resource.id ||
          reference.sourceResourceId !== resource.sourceResourceId ||
          reference.project !== resource.project ||
          reference.pool !== resource.pool ||
          reference.sourceVolume !== resource.sourceVolume ||
          reference.snapshotName !== resource.snapshotName
        ) {
          conflict('Committed snapshot deletion evidence disagrees with its capture.', {
            operationId: operation.id,
            snapshotId: snapshot.id,
            blueprintVolumeName: volume.name,
          })
        }
        referenceCount++
      }
      targets.push({
        target: {
          kind: 'snapshot',
          provider: 'incus',
          project,
          pool: resource.pool,
          volumeName: resource.sourceVolume,
          snapshotName: resource.snapshotName,
        },
        proof: {
          source: 'snapshot',
          operationId: operation.id,
          createResourceId: resource.id,
          snapshotId: snapshot?.id ?? null,
          blueprintVolumeName: volume.name,
        },
      })
    }
  }
  if (
    targets.length !== resources.length ||
    referenceCount !== references.length ||
    snapshots.some(
      snapshot =>
        !operations.some(operation => operation.id === snapshot.createdByOperationId && operation.type === 'snapshot_create'),
    )
  ) {
    conflict('Snapshot deletion cannot prove complete capture and restoration coverage.', {
      capsuleId: capsule.id,
    })
  }
  return targets
}
