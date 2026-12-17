import { CapsuleCreateAbandonmentHandler } from '../operations/create/abandonment'
import { CapsuleCreateRecipeInstaller } from '../operations/create/execution/recipe'
import { CapsuleCreateExecutor } from '../operations/create/executor'
import { CapsuleCreateAcceptance } from '../operations/create/persistence/acceptance'
import { CapsuleCreateClassification } from '../operations/create/persistence/classification'
import { CapsuleCreateCompletion } from '../operations/create/persistence/completion'
import { CapsuleCreateExecution } from '../operations/create/persistence/execution'
import { CapsuleCreateRepository } from '../operations/create/persistence/repository'
import { CapsuleCreateInventoryPolicy } from '../operations/create/policy/inventory'
import { CapsuleCreateCompensation } from '../operations/create/resource/compensate'
import { CapsuleCreateResourcePlanner } from '../operations/create/resource/plan'
import { CapsuleCreateProvisioner } from '../operations/create/resource/provision'
import { CapsuleCreateResourceStore } from '../operations/create/resource/store'
import { CapsuleCreateSubmissionService } from '../operations/create/submission'
import { CapsuleResourceDriver } from '../resource/driver'
import { CapsuleSnapshotStore } from '../snapshot/store'
import type { OperationSupervisor } from '../../../coordination/supervisor'
import type { IncusClient } from '../../../incus/client/index'
import type { ProjectService } from '../../project'
import type { SeedRecipeCatalog } from '../../seed/recipe'
import type { CapsuleOperationEventPublisher, CapsuleStateEventPublisher } from '../events'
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
  abandonment: CapsuleCreateAbandonmentHandler<TDatabase, TTables>
}

/**
 * Composes the create operation vertical slice, which also serves recipe
 * installation and fork.
 *
 * Construction performs no SQL, provider mutation, operation scheduling, event
 * publication, or command registration.
 */
export function composeCapsuleCreateCapability<TDatabase extends PostgresJsDatabase, TTables extends CapsuleTables>(
  options: ComposeCapsuleCreateCapabilityOptions<TDatabase, TTables>,
): ComposedCapsuleCreateCapability<TDatabase, TTables> {
  const inventory = new CapsuleCreateInventoryPolicy(new CapsuleCreateResourcePlanner(), options.project)
  const resources = new CapsuleCreateResourceStore(options.persistence)
  const repository = new CapsuleCreateRepository({
    acceptance: new CapsuleCreateAcceptance(options.persistence, options.operationReader),
    execution: new CapsuleCreateExecution(options.persistence, inventory),
    completion: new CapsuleCreateCompletion(options.persistence, inventory),
    classification: new CapsuleCreateClassification(options.persistence, inventory),
  })
  const driver = new CapsuleResourceDriver(options.incus, options.project)
  const executor = new CapsuleCreateExecutor({
    repository,
    steps: options.operationSteps,
    provisioner: new CapsuleCreateProvisioner({
      resources,
      driver,
    }),
    installer: new CapsuleCreateRecipeInstaller(options.incus),
    compensator: new CapsuleCreateCompensation({
      resources,
      driver,
    }),
    project: options.project,
    channel: options.channel,
    operationEvents: options.operationEvents,
    stateEvents: options.stateEvents,
  })
  const submission = new CapsuleCreateSubmissionService({
    repository,
    executor,
    supervisor: options.supervisor,
    blueprints: options.blueprints,
    recipes: options.recipes,
    images: options.incus.images,
    driver,
    placement: options.placement,
    snapshots: new CapsuleSnapshotStore(options.persistence),
    operationEvents: options.operationEvents,
    stateEvents: options.stateEvents,
  })
  const abandonment = new CapsuleCreateAbandonmentHandler({
    repository,
    operationEvents: options.operationEvents,
    stateEvents: options.stateEvents,
  })
  return {
    submission,
    abandonment,
  }
}
