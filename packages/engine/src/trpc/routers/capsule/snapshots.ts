import {
  CapsuleSnapshotCreateInputSchema,
  CapsuleSnapshotCreateOutputSchema,
  CapsuleSnapshotListOutputSchema,
  CapsuleSnapshotsListInputSchema,
} from '@qiln/core/server'
import { protectedProcedure, router } from '../../init'
import { createUserMutationIdentity } from '../../identity'
import { handleEngineError } from '../../utils'

/**
 * Client boundary for committed capsule snapshot history and Create Snapshot
 * submission.
 *
 * Owner identity and operation actor provenance are derived from authenticated
 * tRPC context. Browser input cannot select provider identities, restoration
 * pins, or weaken Worker-owned snapshot fences.
 *
 * Create returns a durable operation receipt. Clients must refetch
 * authoritative operation, capsule, and committed snapshot state after
 * receiving invalidation events or reconnecting.
 */
export const capsuleSnapshotsRouter = router({
  list: protectedProcedure
    .input(CapsuleSnapshotsListInputSchema.omit({ target: true }))
    .output(CapsuleSnapshotListOutputSchema)
    .query(async ({ ctx, input }) => {
      try {
        return await ctx.engine.capsuleSnapshots.list(ctx.user.id, input.capsuleId)
      } catch (error: unknown) {
        handleEngineError(error)
      }
    }),

  create: protectedProcedure
    .input(CapsuleSnapshotCreateInputSchema.omit({ target: true, actor: true }))
    .output(CapsuleSnapshotCreateOutputSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        const identity = createUserMutationIdentity(ctx.user)
        return await ctx.engine.capsuleSnapshots.create(identity, input)
      } catch (error: unknown) {
        handleEngineError(error)
      }
    }),
})
