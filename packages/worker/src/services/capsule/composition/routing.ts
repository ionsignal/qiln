import { CapsuleBranchProvenance } from '../branch/provenance'
import { PreviewRouteController } from '../routing/preview/controller'
import { PreviewHost } from '../routing/preview/host'
import { PreviewPlanner } from '../routing/preview/plan'
import { PreviewProbe } from '../routing/preview/probe'
import { PreviewService } from '../routing/preview/service'
import { PreviewStore } from '../routing/preview/store'
import type { CapsulePreviewEventPublisher } from '../events'
import type { CaddyClient } from '../../../caddy'
import type { WorkerRoutingConfig } from '../../../types'
import type { CapsulePersistence, CapsuleTables } from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'

const DEFAULT_PREVIEW_VERIFICATION_TIMEOUT_MS = 10_000

export interface ComposeRoutingCapabilityOptions<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  persistence: CapsulePersistence<TDatabase, TTables>
  caddy: CaddyClient
  routing: WorkerRoutingConfig
  previewEvents: CapsulePreviewEventPublisher
}

export interface ComposedRoutingCapability {
  preview: PreviewService
}

export function composeRoutingCapability<TDatabase extends PostgresJsDatabase, TTables extends CapsuleTables>(
  options: ComposeRoutingCapabilityOptions<TDatabase, TTables>,
): ComposedRoutingCapability {
  const store = new PreviewStore(options.persistence)
  const controller = new PreviewRouteController({
    store,
    provenance: new CapsuleBranchProvenance(options.persistence),
    host: new PreviewHost(options.routing.baseDomain),
    planner: new PreviewPlanner(),
    probe: new PreviewProbe({
      ingressEndpoint: options.routing.ingressEndpoint,
      timeoutMs: options.routing.verificationTimeoutMs ?? DEFAULT_PREVIEW_VERIFICATION_TIMEOUT_MS,
    }),
    caddy: options.caddy,
    events: options.previewEvents,
  })
  return {
    preview: new PreviewService({ store, controller }),
  }
}
