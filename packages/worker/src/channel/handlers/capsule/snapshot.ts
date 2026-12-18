import { CapsuleSnapshotCommandName } from '@qiln/core/server'
import { commandOptions } from '../../errors'
import type { ChannelHandlerDependencies } from '../../types'

/**
 * Registers committed snapshot history reads and durable Create Snapshot
 * submission.
 *
 * Mutation receipts prove acceptance or replay. Provider execution continues
 * under the Worker operation supervisor.
 */
export function registerCapsuleSnapshotHandlers({ channel, capsule }: ChannelHandlerDependencies): void {
  channel.handle(
    CapsuleSnapshotCommandName.SNAPSHOTS_LIST,
    async input => await capsule.snapshot.list(input.target.id, input.capsuleId),
    commandOptions,
  )
  channel.handle(
    CapsuleSnapshotCommandName.SNAPSHOT_CREATE,
    async input =>
      await capsule.createSnapshot.submit({
        ownerId: input.target.id,
        actor: input.actor,
        capsuleId: input.capsuleId,
        idempotencyKey: input.idempotencyKey,
      }),
    commandOptions,
  )
}
