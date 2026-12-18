import { registerSshAuthorizedKeysSyncHandler } from './handlers/ssh'
import { registerCapsuleBlueprintHandlers } from './handlers/blueprint'
import { registerCapsuleCreateHandler } from './handlers/capsule/create'
import { registerCapsuleDestroyHandler } from './handlers/capsule/destroy'
import { registerCapsuleReadHandlers } from './handlers/capsule/read'
import { registerCapsuleRuntimeHandlers } from './handlers/capsule/runtime'
import { registerCapsuleSnapshotHandlers } from './handlers/capsule/snapshot'
import type { ChannelHandlerDependencies } from './types'

/**
 * Registers the Worker-side Capsule Channel command responders.
 *
 * Runtime startup invokes this only after singleton acquisition, abandoned
 * operation classification, and capsule runtime reconciliation have completed.
 */
export function registerCapsuleChannelHandlers(dependencies: ChannelHandlerDependencies): void {
  registerSshAuthorizedKeysSyncHandler(dependencies)
  registerCapsuleBlueprintHandlers(dependencies)
  registerCapsuleCreateHandler(dependencies)
  registerCapsuleRuntimeHandlers(dependencies)
  registerCapsuleReadHandlers(dependencies)
  registerCapsuleSnapshotHandlers(dependencies)
  registerCapsuleDestroyHandler(dependencies)
}
