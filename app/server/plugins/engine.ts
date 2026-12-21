import fp from 'fastify-plugin'
import { enginePlugin } from '@qiln/engine/server'

export default fp(
  async server => {
    await server.register(enginePlugin, { channel: server.channel })
    server.log.info('[Engine] Capsule integration initialized.')
  },
  {
    name: 'engine',
    dependencies: ['capsule-channel'],
  },
)
