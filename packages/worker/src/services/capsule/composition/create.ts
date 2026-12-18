import {
  CapsuleCreateAcceptance,
  CapsuleCreateClassification,
  CapsuleCreateCompensation,
  CapsuleCreateCompletion,
  CapsuleCreateEvidence,
  CapsuleCreateExecution,
  CapsuleCreateExecutor,
  CapsuleCreateInventoryPolicy,
  CapsuleCreateProvisioner,
  CapsuleCreateRecipeInstaller,
  CapsuleCreateResourcePlanner,
  CapsuleCreateResourceStore,
  CapsuleCreateSubmissionService,
} from '../operations/create'
import { CapsuleResourceDriver } from '../resource/driver'
import { CapsuleSnapshotStore } from '../snapshot/store'
import type { OperationSupervisor } from '../../../coordination/supervisor'
import type { IncusClient } from '../../../incus/client/index'
import type { ProjectService } from '../../project'
import type { SeedCache, SeedRecipeCatalog } from '../../seed'
import type { CapsuleOperationEventPublisher, CapsuleStateEventPublisher } from '../events'
import type { AbandonedOperationClassifier } from '../operations/abandonment'
import type { CapsuleOperationReader } from '../operations/shared/operationReader'
import type { CapsuleOperationStepStore } from '../operations/shared/operationStepStore'
import type { PlacementService } from '../placement'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type { CapsuleBlueprintRegistry, CapsuleChannel, CapsulePersistence, CapsuleTables } from '@qiln/core/server'

export interface ComposeCapsuleCreateCapabilityOptions<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  incus: IncusClient
  channel: CapsuleChannel
  project: ProjectService
  blueprints: CapsuleBlueprintRegistry
  recipes: SeedRecipeCatalog
  seeds: SeedCache<TDatabase, TTables>
  supervisor: OperationSupervisor
  placement: PlacementService<TDatabase, TTables>
  operationReader: CapsuleOperationReader<TDatabase, TTables>
  operationSteps: CapsuleOperationStepStore<TDatabase, TTables>
  operationEvents: CapsuleOperationEventPublisher
  stateEvents: CapsuleStateEventPublisher
  persistence: CapsulePersistence<TDatabase, TTables>
}

export interface ComposedCapsuleCreateCapability<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  submission: CapsuleCreateSubmissionService<TDatabase, TTables>
  classifier: AbandonedOperationClassifier
}

/**
 * Composes the create operation vertical slice, which also serves shared seed
 * installation, publication, consumption and fork. The cache is supplied by
 * Worker composition so every create executor shares the same waiter registry.
 *
 * Construction performs no SQL, provider mutation, operation scheduling, event
 * publication, or command registration.
 */
export function composeCapsuleCreateCapability<TDatabase extends PostgresJsDatabase, TTables extends CapsuleTables>(
  options: ComposeCapsuleCreateCapabilityOptions<TDatabase, TTables>,
): ComposedCapsuleCreateCapability<TDatabase, TTables> {
  const { persistence, incus, project, seeds, placement } = options
  const inventory = new CapsuleCreateInventoryPolicy(new CapsuleCreateResourcePlanner(), project)
  const resources = new CapsuleCreateResourceStore(persistence)
  const snapshots = new CapsuleSnapshotStore(persistence)
  const evidence = new CapsuleCreateEvidence(persistence.tables, snapshots, seeds.store)
  const classification = new CapsuleCreateClassification(persistence, inventory, evidence)
  const driver = new CapsuleResourceDriver(incus, project)
  const executor = new CapsuleCreateExecutor({
    execution: new CapsuleCreateExecution(persistence, inventory, evidence),
    completion: new CapsuleCreateCompletion(persistence, inventory, evidence),
    classification,
    steps: options.operationSteps,
    provisioner: new CapsuleCreateProvisioner({ resources, driver, seeds }),
    installer: new CapsuleCreateRecipeInstaller(incus),
    seeds,
    compensator: new CapsuleCreateCompensation({ resources, driver }),
    project,
    channel: options.channel,
    operationEvents: options.operationEvents,
    stateEvents: options.stateEvents,
  })
  const submission = new CapsuleCreateSubmissionService({
    driver,
    executor,
    snapshots,
    recipes: options.recipes,
    supervisor: options.supervisor,
    blueprints: options.blueprints,
    images: incus.images,
    placement,
    operationEvents: options.operationEvents,
    stateEvents: options.stateEvents,
    acceptance: new CapsuleCreateAcceptance(persistence, options.operationReader, evidence, placement.storage),
  })
  return {
    submission,
    classifier: classification,
  }
}
