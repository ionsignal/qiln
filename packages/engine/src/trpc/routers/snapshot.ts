import {
  CapsuleSnapshotCreateInputSchema,
  CapsuleSnapshotCreateOutputSchema,
  CapsuleSnapshotListOutputSchema,
  CapsuleSnapshotsListInputSchema,
} from '@qiln/core/server'
import { execute } from '../utils'
import { mutationProcedure, protectedProcedure, router } from '../init'

/**
 * Client boundary for committed snapshot history and Create Snapshot
 * submission.
 *
 * Owner identity and operation actor provenance are derived from authenticated
 * tRPC context. Create returns a durable operation receipt, so clients must
 * refetch authoritative state after invalidation events or reconnecting.
 */
export const snapshotRouter = router({
  list: protectedProcedure
    .input(CapsuleSnapshotsListInputSchema.omit({ target: true }))
    .output(CapsuleSnapshotListOutputSchema)
    .query(({ ctx, input }) => execute(() => ctx.engine.snapshot.list(ctx.user.id, input.capsuleId))),

  create: mutationProcedure
    .input(CapsuleSnapshotCreateInputSchema.omit({ target: true, actor: true }))
    .output(CapsuleSnapshotCreateOutputSchema)
    .mutation(({ ctx, input }) => execute(() => ctx.engine.snapshot.create(ctx.identity, input))),
})
