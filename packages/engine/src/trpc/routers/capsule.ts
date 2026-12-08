import { z } from 'zod'
import {
  CapsuleCreateInputSchema,
  CapsuleCreateOutputSchema,
  CapsuleDestroyOperationInputSchema,
  CapsuleDestroyOperationOutputSchema,
  CapsuleDetailInputSchema,
  CapsuleDetailSchema,
  CapsuleForkInputSchema,
  CapsuleForkOutputSchema,
  CapsuleListOutputSchema,
  CapsuleRuntimeCommandBaseSchema,
  CapsuleStartOutputSchema,
  CapsuleStopOutputSchema,
} from '@qiln/core/server'
import { protectedProcedure, router } from '../init'
import { createUserMutationIdentity } from '../identity'
import { handleEngineError } from '../utils'

// Owner and actor are derived from authenticated context, never browser input.
const serverFields = { target: true, actor: true } as const

const [normalDestroy, forceDestroy] = CapsuleDestroyOperationInputSchema.options
const DestroyInputSchema = z.discriminatedUnion('force', [
  normalDestroy.omit(serverFields),
  forceDestroy.omit(serverFields),
])
const RuntimeInputSchema = CapsuleRuntimeCommandBaseSchema.omit(serverFields)

/**
 * Reads are Worker projections of durable state. Mutations return durable
 * acceptance or replay receipts, so clients must refetch authoritative state to
 * observe execution.
 */
export const capsuleRouter = router({
  list: protectedProcedure.output(CapsuleListOutputSchema).query(async ({ ctx }) => {
    try {
      return await ctx.engine.capsule.list(ctx.user.id)
    } catch (error: unknown) {
      handleEngineError(error)
    }
  }),

  detail: protectedProcedure
    .input(CapsuleDetailInputSchema.omit({ target: true }))
    .output(CapsuleDetailSchema)
    .query(async ({ ctx, input }) => {
      try {
        return await ctx.engine.capsule.detail(ctx.user.id, input.capsuleId)
      } catch (error: unknown) {
        handleEngineError(error)
      }
    }),

  create: protectedProcedure
    .input(CapsuleCreateInputSchema.omit(serverFields))
    .output(CapsuleCreateOutputSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        return await ctx.engine.capsule.create(createUserMutationIdentity(ctx.user), input)
      } catch (error: unknown) {
        handleEngineError(error)
      }
    }),

  fork: protectedProcedure
    .input(CapsuleForkInputSchema.omit(serverFields))
    .output(CapsuleForkOutputSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        return await ctx.engine.capsule.fork(createUserMutationIdentity(ctx.user), input)
      } catch (error: unknown) {
        handleEngineError(error)
      }
    }),

  destroy: protectedProcedure
    .input(DestroyInputSchema)
    .output(CapsuleDestroyOperationOutputSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        return await ctx.engine.capsule.destroy(createUserMutationIdentity(ctx.user), input)
      } catch (error: unknown) {
        handleEngineError(error)
      }
    }),

  start: protectedProcedure
    .input(RuntimeInputSchema)
    .output(CapsuleStartOutputSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        return await ctx.engine.capsule.start(createUserMutationIdentity(ctx.user), input)
      } catch (error: unknown) {
        handleEngineError(error)
      }
    }),

  stop: protectedProcedure
    .input(RuntimeInputSchema)
    .output(CapsuleStopOutputSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        return await ctx.engine.capsule.stop(createUserMutationIdentity(ctx.user), input)
      } catch (error: unknown) {
        handleEngineError(error)
      }
    }),
})
