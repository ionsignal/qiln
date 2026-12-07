import { z } from 'zod'
import {
  CapsuleCreateInputSchema,
  CapsuleCreateOutputSchema,
  CapsuleDestroyOperationInputSchema,
  CapsuleDestroyOperationOutputSchema,
} from '@qiln/core/server'
import { protectedProcedure, router, t } from '../../init'
import { createUserMutationIdentity } from '../../identity'
import { handleEngineError } from '../../utils'
import { capsuleOperationsRouter } from './operations'
import { capsuleReadRouter } from './read'
import { capsuleRuntimeRouter } from './runtime'
import { capsuleSnapshotsRouter } from './snapshots'

// Owner and actor are derived from authenticated context, never browser input.
const serverFields = { target: true, actor: true } as const

const CapsuleCreateMutationInputSchema = CapsuleCreateInputSchema.omit(serverFields)

const [normalDestroy, forceDestroy] = CapsuleDestroyOperationInputSchema.options
const CapsuleDestroyMutationInputSchema = z.discriminatedUnion('force', [
  normalDestroy.omit(serverFields),
  forceDestroy.omit(serverFields),
])

const capsuleLifecycleRouter = router({
  create: protectedProcedure
    .input(CapsuleCreateMutationInputSchema)
    .output(CapsuleCreateOutputSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        const identity = createUserMutationIdentity(ctx.user)
        return await ctx.engine.capsuleOperations.create(identity, input)
      } catch (error: unknown) {
        handleEngineError(error)
      }
    }),

  destroy: protectedProcedure
    .input(CapsuleDestroyMutationInputSchema)
    .output(CapsuleDestroyOperationOutputSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        const identity = createUserMutationIdentity(ctx.user)
        return await ctx.engine.capsuleOperations.destroy(identity, input)
      } catch (error: unknown) {
        handleEngineError(error)
      }
    }),

  operations: capsuleOperationsRouter,
  snapshots: capsuleSnapshotsRouter,
})

export const capsuleRouter = t.mergeRouters(capsuleReadRouter, capsuleRuntimeRouter, capsuleLifecycleRouter)
