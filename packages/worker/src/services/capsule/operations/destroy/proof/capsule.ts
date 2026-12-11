import { IncusError } from '../../../../../errors'
import { readPins, readPlacement } from '../../../pins'
import type { DestroyCapsule, DestroyOperation, DestroyProof } from '../types'

/**
 * Deletion needs immutable footprint attribution, not pristine creation
 * accounting. Mutable names, sizing, statuses, and old diagnostics do not
 * change UUID-derived provider identities. At most one create operation exists
 * per capsule, so the origin is unambiguous.
 */
export function proveCapsule(capsule: DestroyCapsule, operations: readonly DestroyOperation[]): DestroyProof {
  const origin = operations.find(operation => operation.type === 'create')
  if (
    !origin ||
    origin.ownerId !== capsule.ownerId ||
    origin.capsuleId !== capsule.id ||
    origin.status === 'accepted' ||
    origin.status === 'running'
  ) {
    throw new IncusError('Capsule deletion provenance does not resolve an owned terminal create operation.', 'CONFLICT', {
      capsuleId: capsule.id,
    })
  }
  return {
    capsule,
    origin,
    blueprint: readPins(capsule).blueprint,
    placement: readPlacement(capsule),
  }
}
