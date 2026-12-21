import fp from 'fastify-plugin'
import { QilnEngineController } from './controller'
import type { EnginePluginOptions } from './types'

/**
 * Decorates Fastify with Engine services over the injected Capsule Channel.
 * Closing stops only Engine's event fanout; the channel belongs to the caller.
 */
export const enginePlugin = fp(
  async (fastify, options: EnginePluginOptions) => {
    const engine = new QilnEngineController(options.channel)
    fastify.decorate('engine', engine)
    fastify.addHook('onClose', async () => {
      await engine.events.stop()
    })
  },
  {
    name: '@qiln/engine',
  },
)
