import { router } from './init'
import { blueprintRouter } from './routers/blueprint'
import { capsuleRouter } from './routers/capsule'
import { snapshotRouter } from './routers/snapshot'

export const engineRouter = router({
  capsule: capsuleRouter,
  snapshot: snapshotRouter,
  blueprint: blueprintRouter,
})

export type EngineRouter = typeof engineRouter

export * from './utils'
