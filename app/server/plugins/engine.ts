import fp from 'fastify-plugin'
import { enginePlugin } from '@qiln/engine/server'

export default fp(
  async server => {
    const { persistence, config } = server
    await server.register(enginePlugin, {
      persistence,
      config: { nats: config.nats },
    })
    server.log.info('[Engine] Capsule integration initialized.')
  },
  {
    name: 'engine',
    dependencies: ['db'],
  },
)
