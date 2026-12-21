import superjson from 'superjson'
import { initTRPC, TRPCError } from '@trpc/server'
import { createUserMutationIdentity } from './identity'
import type { EngineContext } from '../types'

/**
 * Initialize tRPC with the Library's specific context requirement.
 */
const t = initTRPC.context<EngineContext>().create({
  transformer: superjson,
})

/**
 * Local middleware to enforce authentication within the library's scope.
 */
export const protectedProcedure = t.procedure.use(({ ctx, next }) => {
  if (!ctx.user) {
    throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Not authenticated' })
  }
  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  })
})

/**
 * Mutations receive owner, actor, and administrator authority derived from the
 * authenticated user. Browser input never supplies any of them.
 */
export const mutationProcedure = protectedProcedure.use(({ ctx, next }) =>
  next({
    ctx: {
      identity: createUserMutationIdentity(ctx.user),
    },
  }),
)

export const router = t.router
