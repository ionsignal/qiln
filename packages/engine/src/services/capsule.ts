import {
  CapsuleCreateCommandName,
  CapsuleDestroyCommandName,
  CapsuleReadCommandName,
  CapsuleRuntimeCommandName,
  GlobalError,
  GlobalErrorCode,
  type CapsuleChannel,
  type CapsuleCreateInput,
  type CapsuleDestroyOptions,
  type CapsuleForkInput,
  type CapsuleStartInput,
} from '@qiln/core/server'
import { mutationAuthority, ownerTarget } from './authority'
import type { CapsuleMutationIdentity } from '../types'

// Owner target and actor provenance are trusted Engine context, never caller input.
type ServerFields = 'target' | 'actor'

/**
 * Core owns the defaults for omitted create fields.
 */
export type CapsuleCreateRequest = Omit<CapsuleCreateInput, ServerFields>
export type CapsuleForkRequest = Omit<CapsuleForkInput, ServerFields>

/**
 * The exact capsule and the caller's idempotency key.
 */
export type CapsuleMutationRequest = Omit<CapsuleStartInput, ServerFields>

/**
 * Administrator authorization is part of mutation identity because it is
 * derived from authenticated Host context, not browser input.
 */
export type CapsuleDestroyRequest = CapsuleMutationRequest & CapsuleDestroyOptions

/**
 * Authenticated Engine boundary for capsule reads and durable capsule
 * operations.
 *
 * Reads are Worker projections of durable state, validated by the Capsule
 * Channel. Mutations are submitted with the authorized owner target and
 * immutable actor provenance. Their responses are durable acceptance or replay
 * receipts and do not claim that an asynchronous provider mutation has
 * completed.
 */
export class CapsuleService {
  constructor(private readonly channel: CapsuleChannel) {}

  public list(ownerId: string) {
    return this.channel.command(CapsuleReadCommandName.CAPSULE_LIST, {
      target: ownerTarget(ownerId),
    })
  }

  public detail(ownerId: string, capsuleId: string) {
    return this.channel.command(CapsuleReadCommandName.CAPSULE_DETAIL, {
      target: ownerTarget(ownerId),
      capsuleId,
    })
  }

  public create(identity: CapsuleMutationIdentity, input: CapsuleCreateRequest) {
    return this.channel.command(CapsuleCreateCommandName.CAPSULE_CREATE, {
      ...input,
      ...mutationAuthority(identity),
    })
  }

  /**
   * The Worker proves the snapshot belongs to one of the owner's capsules, so
   * no local ownership check is possible here.
   */
  public fork(identity: CapsuleMutationIdentity, input: CapsuleForkRequest) {
    return this.channel.command(CapsuleCreateCommandName.CAPSULE_FORK, {
      ...input,
      ...mutationAuthority(identity),
    })
  }

  /**
   * Force authorization is evaluated against Host-derived identity. The decision
   * is intentionally not persisted as actor provenance or forwarded to the
   * Worker, which receives only the validated Core destroy option union.
   */
  public async destroy(identity: CapsuleMutationIdentity, input: CapsuleDestroyRequest) {
    if (input.force && !identity.isAdmin) {
      throw new GlobalError('Force destroy requires administrator authorization.', GlobalErrorCode.FORBIDDEN)
    }
    return this.channel.command(CapsuleDestroyCommandName.CAPSULE_DESTROY, {
      ...input,
      ...mutationAuthority(identity),
    })
  }

  public start(identity: CapsuleMutationIdentity, input: CapsuleMutationRequest) {
    return this.channel.command(CapsuleRuntimeCommandName.CAPSULE_START, {
      ...input,
      ...mutationAuthority(identity),
    })
  }

  public stop(identity: CapsuleMutationIdentity, input: CapsuleMutationRequest) {
    return this.channel.command(CapsuleRuntimeCommandName.CAPSULE_STOP, {
      ...input,
      ...mutationAuthority(identity),
    })
  }
}
