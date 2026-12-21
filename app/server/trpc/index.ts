import { engineRouter } from '@qiln/engine/server'
import { apiRouter } from '@server/trpc/routers/api'
import { sshRouter } from '@server/trpc/routers/ssh'
import { authRouter } from '@server/trpc/routers/auth'
import { userRouter } from '@server/trpc/routers/user'
import { discordRouter } from '@server/trpc/routers/discord'
import { router, createCallerFactory, mergeRouters } from '@server/trpc/procedures'

export const appRouter = mergeRouters(
  router({
    api: apiRouter,
    auth: authRouter,
    user: userRouter,
    discord: discordRouter,
    ssh: sshRouter,
    engine: engineRouter,
  }),
)

export type AppRouter = typeof appRouter
export const createCaller = createCallerFactory(appRouter)
export type TRPCCaller = ReturnType<typeof createCaller>
