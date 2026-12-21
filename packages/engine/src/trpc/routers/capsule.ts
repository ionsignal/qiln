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
  CapsuleStreamMessageSchema,
} from '@qiln/core/server'
import { mutationProcedure, protectedProcedure, router } from '../init'
import { execute, handleEngineError } from '../utils'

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
  list: protectedProcedure
    .output(CapsuleListOutputSchema)
    .query(({ ctx }) => execute(() => ctx.engine.capsule.list(ctx.user.id))),

  detail: protectedProcedure
    .input(CapsuleDetailInputSchema.omit({ target: true }))
    .output(CapsuleDetailSchema)
    .query(({ ctx, input }) => execute(() => ctx.engine.capsule.detail(ctx.user.id, input.capsuleId))),

  create: mutationProcedure
    .input(CapsuleCreateInputSchema.omit(serverFields))
    .output(CapsuleCreateOutputSchema)
    .mutation(({ ctx, input }) => execute(() => ctx.engine.capsule.create(ctx.identity, input))),

  fork: mutationProcedure
    .input(CapsuleForkInputSchema.omit(serverFields))
    .output(CapsuleForkOutputSchema)
    .mutation(({ ctx, input }) => execute(() => ctx.engine.capsule.fork(ctx.identity, input))),

  destroy: mutationProcedure
    .input(DestroyInputSchema)
    .output(CapsuleDestroyOperationOutputSchema)
    .mutation(({ ctx, input }) => execute(() => ctx.engine.capsule.destroy(ctx.identity, input))),

  start: mutationProcedure
    .input(RuntimeInputSchema)
    .output(CapsuleStartOutputSchema)
    .mutation(({ ctx, input }) => execute(() => ctx.engine.capsule.start(ctx.identity, input))),

  stop: mutationProcedure
    .input(RuntimeInputSchema)
    .output(CapsuleStopOutputSchema)
    .mutation(({ ctx, input }) => execute(() => ctx.engine.capsule.stop(ctx.identity, input))),

  /**
   * Owner-scoped synchronization stream. It always opens with `resync`, so a
   * client refetches whenever it (re)subscribes.
   */
  events: protectedProcedure.subscription(async function* ({ ctx, signal }) {
    if (!signal) {
      throw new Error('[QilnEngine] Capsule event subscriptions require an AbortSignal.')
    }
    try {
      for await (const message of ctx.engine.events.subscribe(ctx.user.id, signal)) {
        yield CapsuleStreamMessageSchema.parse(message)
      }
    } catch (error: unknown) {
      handleEngineError(error)
    }
  }),
})
