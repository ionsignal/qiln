import path from 'node:path'
import fastify from 'fastify'
import autoload from '@fastify/autoload'
import serve from '@fastify/static'
import superjson from 'superjson'
import { renderPage } from 'vike/server'
import { createTRPCClient, unstable_localLink } from '@trpc/client'
import { appRouter } from '@server/trpc'
import { createContextInner } from '@server/trpc/context'
import { UpgradeRouter } from '@server/websocket/router'
import { logger } from '@server/utils/logger'
import type { FastifyRequest, FastifyReply } from 'fastify'
import type { EnvironmentConfig } from '@/types'

// caddy is the only public listener.
const loopbackHost = '127.0.0.1'

interface DevelopmentTransport {
  close(): Promise<void>
}

async function createFastifyServer(config: EnvironmentConfig) {
  // fastify
  const server = fastify({
    loggerInstance: logger,
    disableRequestLogging: true,
  })
  // add fastify hooks
  const upgrades = new UpgradeRouter(server.server, config.dev)
  server.decorate('config', config)
  server.decorate('upgrades', upgrades)
  // register and setup
  let development: DevelopmentTransport | undefined
  server.addHook('preClose', async () => {
    upgrades.stop()
    await development?.close()
  })
  try {
    const distPath = path.resolve(config.path, 'dist/server')
    await server.register(autoload, {
      forceESM: true,
      dir: path.join(distPath, 'plugins'),
      options: {},
    })
    await server.register(autoload, {
      forceESM: true,
      dir: path.join(distPath, 'routes'),
      options: {},
    })
    if (!config.dev) {
      await server.register(serve, {
        prefix: '/',
        wildcard: false,
        decorateReply: false,
        root: path.join(config.path, 'dist/client'),
      })
    } else {
      const { ViteTransport } = await import('@server/websocket/vite')
      const transport = new ViteTransport(config.development.publicOrigin)
      development = transport
      upgrades.setHmr(() => transport.target())
      const middleware = await transport.open(config.path)
      await server.use(middleware)
    }
  } catch (error: unknown) {
    await server.close().catch(() => undefined)
    throw error
  }

  server.get('*', async (request: FastifyRequest, reply: FastifyReply) => {
    const db = server.db
    const engine = server.engine
    const ssh = server.ssh
    const user = request.session?.user ?? null
    const trpc = createTRPCClient<typeof appRouter>({
      links: [
        unstable_localLink({
          router: appRouter,
          createContext: async () =>
            createContextInner({
              req: request,
              res: reply,
              db,
              engine,
              ssh,
              user,
            }),
          transformer: superjson,
        }),
      ],
    })
    const pageContext = await renderPage({
      trpc,
      user,
      redirectTo: null,
      urlOriginal: request.raw.url ?? '/',
    })
    if (!pageContext.httpResponse) {
      return reply.callNotFound()
    }
    const { statusCode, headers, getReadableNodeStream } = pageContext.httpResponse
    headers.forEach(([name, value]) => reply.header(name, value))
    reply.status(statusCode)
    const stream = await getReadableNodeStream()
    return reply.send(stream)
  })

  async function start() {
    await server.listen({ port: config.port, host: loopbackHost })
  }

  async function stop() {
    await server.close()
  }

  return {
    server,
    start,
    stop,
  }
}

export { createFastifyServer }
