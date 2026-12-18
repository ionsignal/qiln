import { CapsuleDestroyCommandName } from '@qiln/core/server'
import { commandOptions } from '../../errors'
import type { ChannelHandlerDependencies } from '../../types'

/**
 * Registers durable capsule-destroy submission.
 *
 * The handler returns the durable operation receipt without waiting for
 * provider deletion or terminal aggregate completion.
 */
export function registerCapsuleDestroyHandler({ channel, capsule }: ChannelHandlerDependencies): void {
  channel.handle(
    CapsuleDestroyCommandName.CAPSULE_DESTROY,
    async input =>
      await capsule.destroy.submit({
        ownerId: input.target.id,
        actor: input.actor,
        capsuleId: input.capsuleId,
        idempotencyKey: input.idempotencyKey,
        ...(input.force
          ? {
              force: true,
              reason: input.reason,
              acknowledged: input.acknowledged,
            }
          : {
              force: false,
            }),
      }),
    commandOptions,
  )
}
