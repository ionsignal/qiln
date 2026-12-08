import { CapsuleActorType } from '@qiln/core/server'
import type { CapsuleMutationIdentity, EngineContext } from '../types'

type AuthenticatedEngineUser = NonNullable<EngineContext['user']>

/**
 * Derives trusted capsule operation authority from the authenticated server
 * context. Browser input never supplies owner, actor, or administrator status.
 *
 * Only human users authenticate today, so owner and actor share the user ID.
 */
export function createUserMutationIdentity(user: AuthenticatedEngineUser): CapsuleMutationIdentity {
  return {
    ownerId: user.id,
    actor: {
      type: CapsuleActorType.USER,
      id: user.id,
    },
    isAdmin: user.isAdmin,
  }
}
