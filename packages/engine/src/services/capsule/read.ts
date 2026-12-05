import {
  CapsuleReadCommandName,
  TargetType,
  type CapsuleChannel,
  type CapsuleDetailRequest,
} from '@qiln/core/server'

export type CapsuleDetailInput = Pick<CapsuleDetailRequest, 'capsuleId' | 'branchId'>

/**
 * Thin authenticated integration with Worker-owned capsule projections.
 *
 * Owner identity comes from trusted Host context. Historical provenance,
 * manifest availability, preview evidence, and browser URLs remain Worker
 * responsibilities; this service performs no database or catalog reads. Output
 * is validated by the Capsule Channel.
 */
export class CapsuleReadService {
  constructor(private readonly channel: CapsuleChannel) {}

  public list(ownerId: string) {
    return this.channel.command(CapsuleReadCommandName.CAPSULE_LIST, {
      target: {
        type: TargetType.OWNER,
        id: ownerId,
      },
    })
  }

  public detail(ownerId: string, input: CapsuleDetailInput) {
    return this.channel.command(CapsuleReadCommandName.CAPSULE_DETAIL, {
      target: {
        type: TargetType.OWNER,
        id: ownerId,
      },
      capsuleId: input.capsuleId,
      branchId: input.branchId,
    })
  }
}
