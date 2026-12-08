import type { CapsuleActorReference, CapsuleNatsChannelConfig } from '@qiln/core/server'
import type { QilnEngineController } from './controller'
import type { EnginePersistence } from './persistence'

export interface EngineConfig {
  nats: CapsuleNatsChannelConfig
}

export interface EnginePluginOptions {
  persistence: EnginePersistence
  config: EngineConfig
}

/**
 * Context required by the QilnEngine tRPC router.
 *
 * The Host owns authentication and derives administrator authorization from the
 * authenticated session. Engine receives only the minimal trusted identity and
 * authorization fields required by capsule mutation services.
 */
export interface EngineContext {
  user: {
    id: string
    username: string
    isAdmin: boolean
  } | null
  engine: QilnEngineController
}

/**
 * Trusted mutation authority derived from authenticated Engine context.
 *
 * Capsule ownership and operation authorship are intentionally modeled
 * separately. A human currently owns and authors operations with the same user
 * ID, while a future agent boundary may authorize an agent actor to mutate a
 * human-owned capsule without conflating those identities.
 *
 * Administrator status is request-scoped authorization context derived by the
 * Host. It is not browser-controlled actor provenance and is not persisted on
 * capsule operations.
 *
 * Browser input must never construct this value.
 */
export interface CapsuleMutationIdentity {
  readonly ownerId: string
  readonly actor: CapsuleActorReference
  readonly isAdmin: boolean
}
