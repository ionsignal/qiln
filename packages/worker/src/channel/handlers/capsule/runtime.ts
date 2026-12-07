import { CapsuleRuntimeCommandName, type CapsuleCommandHandlerOptions, type CapsuleStart } from '@qiln/core/server'
import { mapWorkerCapsuleCommandError } from '../../errors'
import type { QilnWorkerRuntime } from '../../../runtime'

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
export function registerCapsuleRuntimeHandlers(worker: QilnWorkerRuntime): void {
  const options: CapsuleCommandHandlerOptions = {
    mapError: mapWorkerCapsuleCommandError,
  }
  worker.channel.handle(
    CapsuleRuntimeCommandName.CAPSULE_START,
    async input => await worker.capsule.start.submit(toSubmission(input)),
    options,
  )
  worker.channel.handle(
    CapsuleRuntimeCommandName.CAPSULE_STOP,
    async input => await worker.capsule.stop.submit(toSubmission(input)),
    options,
  )
}
