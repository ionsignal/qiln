import { CapsuleRuntimeCommandName, type CapsuleStart } from '@qiln/core/server'
import { commandOptions } from '../../errors'
import type { ChannelHandlerDependencies } from '../../types'

function toSubmission({ target, actor, capsuleId, idempotencyKey }: CapsuleStart) {
  return {
    ownerId: target.id,
    actor,
    capsuleId,
    idempotencyKey,
  }
}

/**
 * Registers durable start and stop submissions for existing capsules.
 *
 * Handlers return acceptance or replay receipts without waiting for runtime,
 * SSH, or preview coordination. Actor provenance and idempotency keys pass
 * through unchanged from the validated command.
 */
export function registerCapsuleRuntimeHandlers({ channel, capsule }: ChannelHandlerDependencies): void {
  channel.handle(
    CapsuleRuntimeCommandName.CAPSULE_START,
    async input => await capsule.start.submit(toSubmission(input)),
    commandOptions,
  )
  channel.handle(
    CapsuleRuntimeCommandName.CAPSULE_STOP,
    async input => await capsule.stop.submit(toSubmission(input)),
    commandOptions,
  )
}
