import {
  CapsuleSnapshotCreateInputSchema,
  CapsuleSnapshotCreateOutputSchema,
  CapsuleSnapshotListOutputSchema,
  CapsuleSnapshotsListInputSchema,
} from '@qiln/core/server'
import { protectedProcedure, router } from '../init'
import { createUserMutationIdentity } from '../identity'
import { handleEngineError } from '../utils'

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
    .query(async ({ ctx, input }) => {
      try {
        return await ctx.engine.snapshot.list(ctx.user.id, input.capsuleId)
      } catch (error: unknown) {
        handleEngineError(error)
      }
    }),

  create: protectedProcedure
    .input(CapsuleSnapshotCreateInputSchema.omit({ target: true, actor: true }))
    .output(CapsuleSnapshotCreateOutputSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        return await ctx.engine.snapshot.create(createUserMutationIdentity(ctx.user), input)
      } catch (error: unknown) {
        handleEngineError(error)
      }
    }),
})
