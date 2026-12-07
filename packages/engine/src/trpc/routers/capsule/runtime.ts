import {
  CapsuleRuntimeCommandBaseSchema,
  CapsuleStartOutputSchema,
  CapsuleStopOutputSchema,
} from '@qiln/core/server'
import { protectedProcedure, router } from '../../init'
import { createUserMutationIdentity } from '../../identity'
import { handleEngineError } from '../../utils'

// Owner and actor are derived from authenticated context, never browser input.
const CapsuleRuntimeMutationInputSchema = CapsuleRuntimeCommandBaseSchema.omit({ target: true, actor: true })

/**
 * Start and stop return durable acceptance or replay receipts. Clients must
 * refetch authoritative capsule state to observe execution.
 */
export const capsuleRuntimeRouter = router({
  start: protectedProcedure
    .input(CapsuleRuntimeMutationInputSchema)
    .output(CapsuleStartOutputSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        return await ctx.engine.capsuleOperations.start(createUserMutationIdentity(ctx.user), input)
      } catch (error: unknown) {
        handleEngineError(error)
      }
    }),

  stop: protectedProcedure
    .input(CapsuleRuntimeMutationInputSchema)
    .output(CapsuleStopOutputSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        return await ctx.engine.capsuleOperations.stop(createUserMutationIdentity(ctx.user), input)
      } catch (error: unknown) {
        handleEngineError(error)
      }
    }),
})
