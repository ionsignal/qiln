import { CapsuleService } from '../facade'
import { CapsuleRuntimeReconciliationCoordinator } from '../reconciliation'
import {
  CapsuleOperationEventPublisher,
  CapsulePreviewEventPublisher,
  CapsuleStateEventPublisher,
} from '../events'
import { CapsuleOperationAbandonmentCoordinator } from '../operations/abandonment/coordinator'
import { CapsuleOperationReader } from '../operations/shared/operationReader'
import { CapsuleOperationStepStore } from '../operations/shared/operationStepStore'
import { PlacementService } from '../placement'
import { CapsuleOperationReadService } from '../read/operation'
import { CapsuleReadService } from '../read/service'
import { CapsuleReadStore } from '../read/store'
import { PreviewUrl } from '../read/url'
import { PreviewGate } from '../routing/preview/gate'
import { composeCapsuleCreateCapability } from './create'
import { composeDestroyCapability } from './destroy'
import { composeRoutingCapability } from './routing'
import { composeRuntimeCapability } from './runtime'
import { composeCreateSnapshotCapability, composeSnapshotCapability } from './snapshot'
import type { SeedCache, SeedRecipeCatalog } from '../../seed'
import type { CaddyClient } from '../../../caddy'
import type { WorkerRoutingConfig } from '../../../types'
import type { ProjectService } from '../../project'
import type { IncusClient } from '../../../incus/client/index'
import type { OperationSupervisor } from '../../../coordination/supervisor'
import type {
  CapsuleBlueprintRegistry,
  CapsuleChannel,
  CapsulePersistence,
  CapsuleTables,
  HostBindings,
} from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'

const DEFAULT_RUNTIME_RECONCILE_INTERVAL_MS = 15_000

export interface ComposeCapsuleServiceOptions<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  persistence: CapsulePersistence<TDatabase, TTables>
  incus: IncusClient
  channel: CapsuleChannel
  project: ProjectService
  caddy: CaddyClient
  caddyServer: string
  routing: WorkerRoutingConfig
  bindings: HostBindings
  blueprints: CapsuleBlueprintRegistry
  recipes: SeedRecipeCatalog
  seeds: SeedCache<TDatabase, TTables>
  supervisor: OperationSupervisor
}

/**
 * Composes the complete capsule-domain dependency graph for one Worker runtime.
 *
 * The runtime owns the shared seed cache and waiter lifecycle. Every create
 * executor uses that cache. Destroy receives only its transactional publication
 * guard, never a shared-artifact mutation capability.
 *
 * Operation-specific acceptance, execution, provider fencing, compensation,
 * terminal classification, and abandonment policy remain inside their vertical
 * slices.
 *
 * Composition is synchronous and performs no database access, provider
 * mutation, command registration, reconciliation, event publication, or
 * operation scheduling.
 */
export function composeCapsuleService<TDatabase extends PostgresJsDatabase, TTables extends CapsuleTables>(
  options: ComposeCapsuleServiceOptions<TDatabase, TTables>,
): CapsuleService<TDatabase, TTables> {
  const { persistence, incus, channel, project, seeds, supervisor } = options
  const operationEvents = new CapsuleOperationEventPublisher(channel)
  const stateEvents = new CapsuleStateEventPublisher(channel)
  const previewEvents = new CapsulePreviewEventPublisher(channel)
  const operationReader = new CapsuleOperationReader(persistence)
  const operationSteps = new CapsuleOperationStepStore(persistence, operationEvents)
  const previewGate = new PreviewGate(persistence)
  const placement = new PlacementService(persistence, options.bindings, incus.resources)
  const reads = new CapsuleReadStore(persistence)
  const read = new CapsuleReadService(reads, new PreviewUrl(options.routing.publicOrigin))
  const history = new CapsuleOperationReadService(reads)
  const route = composeRoutingCapability({
    persistence,
    caddy: options.caddy,
    routing: options.routing,
    previewEvents,
  })
  const create = composeCapsuleCreateCapability({
    persistence,
    incus,
    channel,
    project,
    blueprints: options.blueprints,
    recipes: options.recipes,
    seeds,
    supervisor,
    placement,
    operationReader,
    operationSteps,
    operationEvents,
    stateEvents,
  })
  const destroy = composeDestroyCapability({
    persistence,
    incus,
    caddy: options.caddy,
    caddyServer: options.caddyServer,
    channel,
    project,
    seeds: seeds.store,
    supervisor,
    operationSteps,
    operationEvents,
    stateEvents,
    previewGate,
  })
  const createSnapshot = composeCreateSnapshotCapability({
    persistence,
    incus,
    channel,
    supervisor,
    placement,
    operationSteps,
    operationEvents,
    stateEvents,
    previewGate,
  })
  const snapshot = composeSnapshotCapability({
    persistence,
  })
  const runtime = composeRuntimeCapability({
    persistence,
    incus,
    channel,
    project,
    supervisor,
    operationSteps,
    operationEvents,
    stateEvents,
    previews: route.preview,
    previewGate,
  })
  const reconciliation = new CapsuleRuntimeReconciliationCoordinator({
    runtime: runtime.reconciler,
    preview: route.preview,
    intervalMs: options.routing.reconcileIntervalMs ?? DEFAULT_RUNTIME_RECONCILE_INTERVAL_MS,
  })
  const abandonment = new CapsuleOperationAbandonmentCoordinator({
    reader: operationReader,
    steps: operationSteps,
    classifiers: {
      create: create.classifier,
      destroy: destroy.classifier,
      snapshot_create: createSnapshot.classifier,
      ...runtime.classifiers,
    },
    operationEvents,
    stateEvents,
  })
  return new CapsuleService({
    create: create.submission,
    destroy: destroy.submission,
    createSnapshot: createSnapshot.submission,
    start: runtime.start,
    stop: runtime.stop,
    runtime: runtime.reconciler,
    read,
    history,
    snapshot,
    preview: route.preview,
    reconciliation,
    abandonment,
  })
}
