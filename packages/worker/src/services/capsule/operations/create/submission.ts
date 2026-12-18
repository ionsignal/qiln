import type {
  CapsuleBlueprintPin,
  CapsuleBlueprintRegistry,
  CapsuleCreateReceipt,
  CapsuleTables,
  CapsuleVolumeSourcePins,
  SeedRecipeBundle,
} from '@qiln/core/server'
import { IncusError } from '../../../../errors'
import { blueprintSources, forkSources, requestHash, type VolumeSourceEntry } from './input'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type { CapsuleCreateExecutor } from './executor'
import type { CapsuleCreateAcceptance } from './persistence/acceptance'
import type { OperationSupervisor } from '../../../../coordination'
import type { IncusImagesClient } from '../../../../incus/client/images'
import type { SeedRecipeCatalog } from '../../../seed'
import type { PlacementService } from '../../placement'
import type { CapsuleResourceDriver } from '../../resource/driver'
import type { CapsuleSnapshotStore } from '../../snapshot/store'
import type { CapsuleOperationEventPublisher, CapsuleStateEventPublisher } from '../../events'
import type {
  CapsuleCreateAcceptanceResult,
  CapsuleCreateSubmissionInput,
  CapsuleForkSubmissionInput,
} from './types'

export interface CapsuleCreateSubmissionDependencies<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  acceptance: CapsuleCreateAcceptance<TDatabase, TTables>
  executor: CapsuleCreateExecutor<TDatabase, TTables>
  supervisor: OperationSupervisor
  blueprints: CapsuleBlueprintRegistry
  recipes: SeedRecipeCatalog
  images: IncusImagesClient
  driver: CapsuleResourceDriver
  placement: PlacementService<TDatabase, TTables>
  snapshots: CapsuleSnapshotStore<TDatabase, TTables>
  operationEvents: CapsuleOperationEventPublisher
  stateEvents: CapsuleStateEventPublisher
}

/**
 * Accepts or replays capsule creation and forking, and schedules only newly
 * accepted work.
 *
 * Mutable Blueprint and recipe catalog state is consulted only after the
 * acceptance boundary has confirmed that no durable idempotent replay exists.
 * Once accepted, the executor reloads immutable evidence from PostgreSQL.
 */
export class CapsuleCreateSubmissionService<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(private readonly dependencies: CapsuleCreateSubmissionDependencies<TDatabase, TTables>) {}

  public async submit(input: CapsuleCreateSubmissionInput): Promise<CapsuleCreateReceipt> {
    const { acceptance, blueprints, images, placement } = this.dependencies
    const hash = requestHash(input)
    const replay = await acceptance.findReplay(input.ownerId, input.actor, input.idempotencyKey, hash)
    if (replay) {
      return replay.receipt
    }
    const blueprintPin = blueprints.pin(input.blueprintName, input.blueprintDigest)
    const recipe = await this.recipe(blueprintPin)
    const placementPin = await placement.resolve(blueprintPin.blueprint)
    const rootfsImagePin = await images.resolve(
      blueprintPin.blueprint.image_alias,
      'default',
      recipe?.manifest.platform.architecture,
    )
    if (recipe && recipe.manifest.platform.image_fingerprint !== rootfsImagePin.fingerprint) {
      throw new IncusError('The reviewed seed recipe is incompatible with the resolved base image.', 'CONFLICT', {
        recipe: recipe.manifest.name,
        revision: recipe.manifest.revision,
        expectedFingerprint: recipe.manifest.platform.image_fingerprint,
        actualFingerprint: rootfsImagePin.fingerprint,
      })
    }
    const volumeSources = await this.pinSources(blueprintSources(blueprintPin, placementPin.pool))
    return this.admit(
      await acceptance.accept({
        ...input,
        requestHash: hash,
        blueprintPin,
        rootfsImagePin,
        placementPin,
        volumeSources,
        recipe,
      }),
    )
  }

  /**
   * Forks a committed snapshot into a new capsule. Provider reads happen before
   * acceptance, as image resolution does; acceptance rechecks the source under
   * its lock. A fork never consults the recipe catalog or seed cache.
   */
  public async fork(input: CapsuleForkSubmissionInput): Promise<CapsuleCreateReceipt> {
    const { acceptance, snapshots, placement } = this.dependencies
    const hash = requestHash(input)
    const replay = await acceptance.findReplay(input.ownerId, input.actor, input.idempotencyKey, hash)
    if (replay) {
      return replay.receipt
    }
    const snapshot = await snapshots.find(input.ownerId, input.snapshotId)
    const placementPin = await placement.resolve(snapshot.blueprintPin.blueprint)
    if (snapshot.resources.some(resource => resource.pool !== placementPin.pool)) {
      throw new IncusError('Fork source snapshots are stored outside the host storage pool.', 'CONFLICT', {
        snapshotId: input.snapshotId,
        pool: placementPin.pool,
      })
    }
    const volumeSources = await this.pinSources(forkSources(snapshot))
    return this.admit(
      await acceptance.acceptFork({
        ...input,
        requestHash: hash,
        sourceCapsuleId: snapshot.capsuleId,
        placementPin,
        volumeSources,
      }),
    )
  }

  private async recipe(blueprint: CapsuleBlueprintPin): Promise<SeedRecipeBundle | null> {
    const requirement = blueprint.blueprint.recipe
    return requirement ? await this.dependencies.recipes.resolve(requirement) : null
  }

  private async pinSources(entries: readonly VolumeSourceEntry[]): Promise<CapsuleVolumeSourcePins> {
    return Object.fromEntries(
      await Promise.all(
        entries.map(async ([volumeName, ref]) => [volumeName, await this.dependencies.driver.pinSnapshot(ref)] as const),
      ),
    )
  }

  private admit(accepted: CapsuleCreateAcceptanceResult): CapsuleCreateReceipt {
    if (!accepted.newlyAccepted) {
      return accepted.receipt
    }
    const { operationEvents, stateEvents, supervisor, executor } = this.dependencies
    operationEvents.publishChanged(accepted.operation)
    stateEvents.publishChanged(accepted.operation.ownerId, accepted.capsule)
    const operationId = accepted.receipt.operationId

    // A false result leaves the durable operation accepted. The next Worker
    // startup will classify it without issuing provider mutations.
    supervisor.schedule(operationId, () => executor.execute(operationId))

    return accepted.receipt
  }
}
