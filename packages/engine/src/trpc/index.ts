import { t } from './init'
import { blueprintRouter } from './routers/blueprint'
import { capsuleRouter } from './routers/capsule'
import { snapshotRouter } from './routers/snapshot'

export const engineRouter = t.router({
  status: t.procedure.query(() => {
    return {
      status: 'QilnEngine Capsule Channel Operational',
      version: '0.0.1',
    }
  }),
  capsule: capsuleRouter,
  snapshot: snapshotRouter,
  blueprint: blueprintRouter,
})

export type EngineRouter = typeof engineRouter

export * from './utils'
