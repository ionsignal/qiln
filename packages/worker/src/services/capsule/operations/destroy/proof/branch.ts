import { verifyCapsuleBlueprintPin, type CapsuleTables } from '@qiln/core/server'
import { IncusError } from '../../../../../errors'
import type { DestroyBranch, DestroyBranchProof, DestroyOperation } from '../types'

type CreateExtension = CapsuleTables['capsuleCreateOperations']['$inferSelect']

/**
 * Deletion needs immutable footprint attribution, not pristine creation
 * accounting. Mutable branch names, sizing, statuses, and old diagnostics do
 * not change UUID-derived provider identities.
 */
export function proveBranch(
  branch: DestroyBranch,
  operations: ReadonlyMap<string, DestroyOperation>,
  creates: readonly CreateExtension[],
): DestroyBranchProof {
  const matches = creates.filter(candidate => candidate.rootBranchId === branch.id)
  if (matches.length !== 1) {
    throw new IncusError('Branch deletion requires one unambiguous create provenance record.', 'CONFLICT', {
      branchId: branch.id,
    })
  }
  const create = matches[0]!
  const origin = operations.get(create.operationId)
  if (
    !origin ||
    origin.type !== 'create' ||
    origin.ownerId !== branch.ownerId ||
    origin.capsuleId !== branch.capsuleId ||
    origin.status === 'accepted' ||
    origin.status === 'running'
  ) {
    throw new IncusError(
      'Branch deletion provenance does not resolve an owned terminal origin operation.',
      'CONFLICT',
      {
        branchId: branch.id,
        operationId: create.operationId,
      },
    )
  }
  const blueprint = verifyCapsuleBlueprintPin(create.blueprintPin)
  if (
    blueprint.name !== create.blueprintName ||
    blueprint.digest !== create.blueprintDigest ||
    branch.blueprintName !== blueprint.name ||
    branch.blueprintDigest !== blueprint.digest
  ) {
    throw new IncusError('Branch deletion footprint disagrees with its immutable Blueprint identity.', 'CONFLICT', {
      branchId: branch.id,
      operationId: origin.id,
    })
  }
  return {
    branch,
    origin,
    blueprint,
  }
}
