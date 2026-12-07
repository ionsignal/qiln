import { CapsuleReadCommandName, TargetType, type CapsuleChannel } from '@qiln/core/server'

/**
 * Thin authenticated integration with Worker-owned capsule projections.
 *
 * Owner identity comes from trusted Host context. Pinned manifest evidence,
 * preview state, and browser URLs remain Worker responsibilities; this service
 * performs no database or catalog reads. Output is validated by the Capsule
 * Channel.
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

  public detail(ownerId: string, capsuleId: string) {
    return this.channel.command(CapsuleReadCommandName.CAPSULE_DETAIL, {
      target: {
        type: TargetType.OWNER,
        id: ownerId,
      },
      capsuleId,
    })
  }
}
