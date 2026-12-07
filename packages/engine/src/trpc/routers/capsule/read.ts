import { CapsuleDetailInputSchema, CapsuleDetailSchema, CapsuleListOutputSchema } from '@qiln/core/server'
import { protectedProcedure, router } from '../../init'
import { handleEngineError } from '../../utils'

/**
 * Capsule reads are Worker projections of durable state. Browser input never
 * supplies an owner target.
 */
export const capsuleReadRouter = router({
  list: protectedProcedure.output(CapsuleListOutputSchema).query(async ({ ctx }) => {
    try {
      return await ctx.engine.capsuleRead.list(ctx.user.id)
    } catch (error: unknown) {
      handleEngineError(error)
    }
  }),

  detail: protectedProcedure
    .input(CapsuleDetailInputSchema.omit({ target: true }))
    .output(CapsuleDetailSchema)
    .query(async ({ ctx, input }) => {
      try {
        return await ctx.engine.capsuleRead.detail(ctx.user.id, input.capsuleId)
      } catch (error: unknown) {
        handleEngineError(error)
      }
    }),
})
