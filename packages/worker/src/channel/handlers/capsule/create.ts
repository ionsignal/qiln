import { CapsuleCreateCommandName } from '@qiln/core/server'
import { commandOptions } from '../../errors'
import type { ChannelHandlerDependencies } from '../../types'

/**
 * Registers durable capsule-create and fork submission.
 *
 * The operation service returns after durable acceptance or idempotent replay.
 * Provider execution remains supervised and asynchronous.
 */
export function registerCapsuleCreateHandler({ channel, capsule }: ChannelHandlerDependencies): void {
  channel.handle(
    CapsuleCreateCommandName.CAPSULE_CREATE,
    async input =>
      await capsule.create.submit({
        ownerId: input.target.id,
        actor: input.actor,
        name: input.name,
        idempotencyKey: input.idempotencyKey,
        blueprintName: input.blueprintName,
        blueprintDigest: input.blueprintDigest,
        cpu: input.cpu,
        memory: input.memory,
      }),
    commandOptions,
  )
  channel.handle(
    CapsuleCreateCommandName.CAPSULE_FORK,
    async ({ target, ...fork }) => await capsule.create.fork({ ownerId: target.id, ...fork }),
    commandOptions,
  )
}
