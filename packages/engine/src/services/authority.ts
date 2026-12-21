import { TargetType, type TargetOwner } from '@qiln/core/server'
import type { CapsuleMutationIdentity } from '../types'

export function ownerTarget(ownerId: string): TargetOwner {
  return {
    type: TargetType.OWNER,
    id: ownerId,
  }
}

/**
 * Trusted command fields derived from Engine context. Services spread them after
 * request input, so supplied values can never override owner or actor authority.
 */
export function mutationAuthority({ ownerId, actor }: CapsuleMutationIdentity) {
  return {
    target: ownerTarget(ownerId),
    actor,
  }
}
