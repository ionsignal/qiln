import {
  CapsuleOperationType,
  type CapsuleBlueprintPin,
  type CapsuleBlueprintRegistry,
  type CapsuleCreateReceipt,
  type CapsuleRootfsImagePin,
  type CapsuleTables,
  type CapsuleVolumeSourcePins,
  type SeedRecipeBundle,
} from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { IncusError } from '../../../../errors'
import { createOperationRequestHash } from '../shared'
import type { OperationSupervisor } from '../../../../coordination'
import type { IncusImagesClient } from '../../../../incus/client/images'
import type { SeedRecipeCatalog } from '../../../seed/recipe'
import type { CapsuleOperationEventPublisher, CapsuleStateEventPublisher } from '../../events'
import type { PlacementService } from '../../placement'
import type { CapsuleResourceDriver } from '../../resource/driver'
import type { VolumeSourceRef } from '../../resource/types'
import type { CapsuleSnapshotStore } from '../../snapshot/store'
import type { CapsuleCreateExecutor } from './executor'
import type { CapsuleCreateRepository } from './persistence/repository'
import type {
  CapsuleCreateAcceptanceResult,
  CapsuleCreateSubmissionInput,
  CapsuleForkSubmissionInput,
} from './types'

// Seed snapshots live in the default project, like the base images.
const SEED_PROJECT = 'default'

type VolumeSourceEntry = readonly [volumeName: string, ref: VolumeSourceRef]

interface CapsuleCreateRequestIdentity {
  operationType: typeof CapsuleOperationType.CREATE
  cpu: string
  memory: string
  name: string
  blueprintName: string
  blueprintDigest: string
  actor: CapsuleCreateSubmissionInput['actor']
}

export interface CapsuleCreateSubmissionDependencies<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  repository: CapsuleCreateRepository<TDatabase, TTables>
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
 * Mutable blueprint and recipe catalog state is consulted only after the
 * repository has confirmed that no durable idempotent replay exists. Once
 * accepted, the executor reloads the immutable pins and recipe from PostgreSQL.
 */
export class CapsuleCreateSubmissionService<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(private readonly dependencies: CapsuleCreateSubmissionDependencies<TDatabase, TTables>) {}

  public async submit(input: CapsuleCreateSubmissionInput): Promise<CapsuleCreateReceipt> {
    const { repository, blueprints, images, placement } = this.dependencies
    const requestHash = createOperationRequestHash(
      {
        operationType: CapsuleOperationType.CREATE,
        actor: input.actor,
        name: input.name,
        blueprintName: input.blueprintName,
        blueprintDigest: input.blueprintDigest,
        cpu: input.cpu,
        memory: input.memory,
      } satisfies CapsuleCreateRequestIdentity,
      'capsule create request',
    )

    /**
     * This preflight is intentionally outside acceptance. A valid replay must
     * not depend on the mutable blueprint catalog still containing the original
     * definition.
     */
    const replay = await repository.findReplay(input.ownerId, input.actor, input.idempotencyKey, requestHash)
    if (replay) {
      return replay.receipt
    }
    const blueprintPin = blueprints.pin(input.blueprintName, input.blueprintDigest)
    const placementPin = await placement.resolve(blueprintPin.blueprint)
    const rootfsImagePin = await images.resolve(blueprintPin.blueprint.image_alias)
    const volumeSources = await this.pinSources(this.seedSources(blueprintPin, placementPin.pool))
    const recipe = await this.recipe(blueprintPin, rootfsImagePin)
    /**
     * The repository repeats replay detection during acceptance so concurrent
     * submissions remain race-safe after the preflight lookup.
     */
    return this.admit(
      await repository.accept({
        ...input,
        requestHash,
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
   * acceptance, as image resolution does; the repository rechecks the source
   * under its lock. A fork restores an installed recipe volume and never
   * reinstalls it.
   */
  public async fork(input: CapsuleForkSubmissionInput): Promise<CapsuleCreateReceipt> {
    const { repository, snapshots, placement } = this.dependencies
    const requestHash = createOperationRequestHash(
      {
        operationType: CapsuleOperationType.CREATE,
        actor: input.actor,
        snapshotId: input.snapshotId,
        name: input.name,
      },
      'capsule fork request',
    )
    const replay = await repository.findReplay(input.ownerId, input.actor, input.idempotencyKey, requestHash)
    if (replay) {
      return replay.receipt
    }

    const snapshot = await snapshots.find(input.ownerId, input.snapshotId)
    const placementPin = await placement.resolve(snapshot.blueprint)
    // Volumes are cloned within one pool, so snapshots stored elsewhere cannot seed this fork.
    if (snapshot.resources.some(resource => resource.pool !== placementPin.pool)) {
      throw new IncusError('Fork source snapshots are stored outside the host storage pool.', 'CONFLICT', {
        snapshotId: input.snapshotId,
        pool: placementPin.pool,
      })
    }
    const volumeSources = await this.pinSources(
      snapshot.resources.map(
        resource =>
          [
            resource.blueprintVolumeName,
            {
              project: resource.project,
              pool: resource.pool,
              volume: resource.sourceVolume,
              snapshot: resource.snapshotName,
            },
          ] as const,
      ),
    )
    return this.admit(
      await repository.acceptFork({
        ...input,
        requestHash,
        sourceCapsuleId: snapshot.capsuleId,
        placementPin,
        volumeSources,
      }),
    )
  }

  /**
   * Resolves the reviewed recipe a Blueprint installs from. Its exact image
   * pin must agree with the rootfs this capsule is built from.
   */
  private async recipe(blueprint: CapsuleBlueprintPin, rootfs: CapsuleRootfsImagePin): Promise<SeedRecipeBundle | null> {
    const requirement = blueprint.blueprint.recipe
    if (requirement === undefined) {
      return null
    }
    const bundle = await this.dependencies.recipes.resolve(requirement)
    if (bundle.manifest.platform.image_fingerprint !== rootfs.fingerprint) {
      throw new IncusError(`Seed recipe '${requirement.name}' is not compatible with the resolved base image.`, 'CONFLICT', {
        recipe: requirement.name,
        revision: requirement.revision,
        expectedFingerprint: bundle.manifest.platform.image_fingerprint,
        actualFingerprint: rootfs.fingerprint,
      })
    }
    return bundle
  }

  private seedSources(blueprint: CapsuleBlueprintPin, pool: string): VolumeSourceEntry[] {
    return blueprint.blueprint.provisioning.volumes.flatMap((volume): VolumeSourceEntry[] =>
      volume.type === 'clone'
        ? [
            [
              volume.name,
              {
                project: SEED_PROJECT,
                pool,
                volume: volume.source.volume,
                snapshot: volume.source.snapshot,
              },
            ],
          ]
        : [],
    )
  }

  private async pinSources(entries: readonly VolumeSourceEntry[]): Promise<CapsuleVolumeSourcePins> {
    return Object.fromEntries(
      await Promise.all(
        entries.map(async ([volumeName, ref]) => [volumeName, await this.dependencies.driver.pinSnapshot(ref)]),
      ),
    )
  }

  private admit(acceptance: CapsuleCreateAcceptanceResult): CapsuleCreateReceipt {
    if (!acceptance.newlyAccepted) {
      return acceptance.receipt
    }
    const { operationEvents, stateEvents, supervisor, executor } = this.dependencies
    operationEvents.publishChanged(acceptance.operation)
    stateEvents.publishChanged(acceptance.operation.ownerId, acceptance.capsule)
    const operationId = acceptance.receipt.operationId

    // A false result leaves the durable operation accepted. The next Worker
    // startup will classify it without issuing provider mutations.
    supervisor.schedule(operationId, () => executor.execute(operationId))

    return acceptance.receipt
  }
}
