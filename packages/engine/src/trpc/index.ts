import { router } from './init'
import { blueprintRouter } from './routers/blueprint'
import { capsuleRouter } from './routers/capsule'
import { operationRouter } from './routers/operation'
import { snapshotRouter } from './routers/snapshot'

export const engineRouter = router({
  capsule: capsuleRouter,
  operation: operationRouter,
  snapshot: snapshotRouter,
  blueprint: blueprintRouter,
})

export type EngineRouter = typeof engineRouter

export * from './utils'
