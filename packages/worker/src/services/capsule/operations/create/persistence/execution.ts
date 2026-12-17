import { and, eq, isNull } from 'drizzle-orm'
import {
  CapsuleOperationStatus,
  CapsuleOperationType,
  verifySeedRecipeBundle,
  type CapsuleBlueprintPin,
  type CapsulePersistence,
  type CapsuleTables,
  type CapsuleTransaction,
  type CapsuleVolumeSourcePins,
} from '@qiln/core/server'
import { IncusError } from '../../../../../errors'
import { lockOperation, lockResources } from '../../../locks'
import { readPins, readPlacement, readVolumeSources } from '../../../pins'
import { createCapsuleResourceInventoryDigest } from '../../../resource/inventory'
import { createResourceInventoryEntries } from '../resource/plan'
import { toCreateOperationTransition } from './result'
import type { CapsuleOperationTransitionOutput } from '../../shared'
import type { CapsuleCreateInventoryPolicy } from '../policy/inventory'
import type { CapsuleCreateResourcePlan } from '../resource/types'
import type { CapsuleCreateExecutionInput, CapsuleCreateRecipe } from '../types'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'

/**
 * Owns durable execution input, claim, complete inventory, provider intent, and
 * recipe installation evidence.
 *
 * Each authority boundary validates its locked operation and capsule. Provider
 * execution cannot reuse a transport payload as immutable execution authority.
 */
export class CapsuleCreateExecution<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(
    private readonly persistence: CapsulePersistence<TDatabase, TTables>,
    private readonly inventory: CapsuleCreateInventoryPolicy,
  ) {}

  public async loadExecution(operationId: string): Promise<CapsuleCreateExecutionInput> {
    return await this.persistence.db.transaction(async tx => {
      const { operation, capsule } = await this.lockInput(tx, operationId, CapsuleOperationStatus.ACCEPTED)
      const pins = readPins(capsule)
      const volumeSources = readVolumeSources(capsule)
      return {
        operationId: operation.id,
        capsuleId: capsule.id,
        ownerId: capsule.ownerId,
        name: capsule.name,
        blueprintPin: pins.blueprint,
        rootfsImagePin: pins.rootfsImagePin,
        placementPin: readPlacement(capsule),
        volumeSources,
        recipe: await this.recipe(tx, operation.id, pins.blueprint, volumeSources),
        cpu: capsule.cpu,
        memory: capsule.memory,
      }
    })
  }

  public async claim(operationId: string): Promise<CapsuleOperationTransitionOutput> {
    const operations = this.persistence.tables.capsuleOperations
    return await this.persistence.db.transaction(async tx => {
      await this.lockInput(tx, operationId, CapsuleOperationStatus.ACCEPTED)
      const now = new Date()
      const [claimed] = await tx
        .update(operations)
        .set({
          status: CapsuleOperationStatus.RUNNING,
          executionStartedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(operations.id, operationId),
            eq(operations.type, CapsuleOperationType.CREATE),
            eq(operations.status, CapsuleOperationStatus.ACCEPTED),
            isNull(operations.providerMutationStartedAt),
          ),
        )
        .returning()
      if (!claimed) {
        throw new IncusError('Capsule create operation could not be claimed from accepted to running.', 'CONFLICT', {
          operationId,
        })
      }
      return toCreateOperationTransition(claimed)
    })
  }

  /**
   * Commits every planned identity and its digest in one transaction, then
   * returns the validated plan the executor provisions from.
   *
   * This is initial materialization, not recovery or replay. Existing partial
   * evidence must remain visible for conservative failure classification.
   */
  public async materialize(operationId: string): Promise<CapsuleCreateResourcePlan> {
    const { capsules, capsuleResources } = this.persistence.tables
    return await this.persistence.db.transaction(async tx => {
      const { operation, capsule } = await this.lockInput(tx, operationId, CapsuleOperationStatus.RUNNING)
      const existing = await lockResources<TDatabase>(tx, this.persistence.tables, capsule.id)
      if (capsule.resourceInventoryDigest !== null || existing.length > 0) {
        throw new IncusError('Capsule create inventory already contains durable evidence.', 'CONFLICT', {
          operationId,
          capsuleId: capsule.id,
          resourceCount: existing.length,
        })
      }
      const plan = this.inventory.plan(capsule)
      const entries = createResourceInventoryEntries(plan)
      const digest = createCapsuleResourceInventoryDigest(entries, 'capsule create planned resource inventory')
      const [updated] = await tx
        .update(capsules)
        .set({
          resourceInventoryDigest: digest,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(capsules.id, capsule.id),
            eq(capsules.lifecycleStatus, 'provisioning'),
            isNull(capsules.resourceInventoryDigest),
          ),
        )
        .returning()
      if (!updated) {
        throw new IncusError('Failed to persist the capsule resource inventory proof.', 'CONFLICT', {
          operationId,
          capsuleId: capsule.id,
        })
      }
      await tx.insert(capsuleResources).values(
        entries.map(entry => ({
          ownerId: operation.ownerId,
          capsuleId: capsule.id,
          createdByOperationId: operation.id,
          lastOperationId: operation.id,
          provider: entry.provider,
          resourceType: entry.resourceType,
          resourceKey: entry.resourceKey,
          blueprintVolumeName: entry.blueprintVolumeName,
          cleanupPolicy: entry.cleanupPolicy,
          metadata: entry.metadata,
        })),
      )
      const resources = await lockResources<TDatabase>(tx, this.persistence.tables, capsule.id)
      this.inventory.assertComplete(operation.id, updated, resources, true)
      return plan
    })
  }

  /**
   * Commits the operation-wide provider-intent fence.
   *
   * The complete untouched ledger must be proven again under the same locks.
   * This write must complete before namespace creation or any other Incus
   * state-changing call.
   */
  public async commitProviderIntent(operationId: string): Promise<void> {
    const operations = this.persistence.tables.capsuleOperations
    await this.persistence.db.transaction(async tx => {
      const { operation, capsule } = await this.lockInput(tx, operationId, CapsuleOperationStatus.RUNNING)
      const resources = await lockResources<TDatabase>(tx, this.persistence.tables, capsule.id)
      this.inventory.assertComplete(operation.id, capsule, resources, true)
      const now = new Date()
      const [updated] = await tx
        .update(operations)
        .set({
          providerMutationStartedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(operations.id, operationId),
            eq(operations.type, CapsuleOperationType.CREATE),
            eq(operations.status, CapsuleOperationStatus.RUNNING),
            isNull(operations.providerMutationStartedAt),
          ),
        )
        .returning({
          id: operations.id,
        })
      if (!updated) {
        throw new IncusError('Failed to commit the capsule create provider-intent fence.', 'CONFLICT', {
          operationId,
        })
      }
    })
  }

  /**
   * Records confirmed recipe installation. Completion requires this evidence
   * whenever a recipe was accepted.
   */
  public async installed(operationId: string): Promise<void> {
    const installs = this.persistence.tables.capsuleRecipeInstalls
    await this.persistence.db.transaction(async tx => {
      const { operation, capsule } = await lockOperation<TDatabase>(
        tx,
        this.persistence.tables,
        operationId,
        CapsuleOperationType.CREATE,
      )
      if (
        operation.status !== CapsuleOperationStatus.RUNNING ||
        operation.providerMutationStartedAt === null ||
        capsule.lifecycleStatus !== 'provisioning'
      ) {
        throw new IncusError('Recipe installation requires a fenced running create.', 'CONFLICT', { operationId })
      }
      const [updated] = await tx
        .update(installs)
        .set({ installedAt: new Date() })
        .where(and(eq(installs.operationId, operationId), isNull(installs.installedAt)))
        .returning({ operationId: installs.operationId })
      if (!updated) {
        throw new IncusError('Failed to record capsule recipe installation.', 'CONFLICT', { operationId })
      }
    })
  }

  /**
   * A recipe volume is filled by exactly one source: the recipe accepted with
   * this create, or the snapshot a fork restores.
   */
  private async recipe(
    tx: CapsuleTransaction<TDatabase>,
    operationId: string,
    blueprint: CapsuleBlueprintPin,
    volumeSources: CapsuleVolumeSourcePins,
  ): Promise<CapsuleCreateRecipe | null> {
    const installs = this.persistence.tables.capsuleRecipeInstalls
    const [install] = await tx.select().from(installs).where(eq(installs.operationId, operationId)).limit(1)
    const requirement = blueprint.blueprint.recipe
    if (requirement === undefined || Object.hasOwn(volumeSources, requirement.volume)) {
      if (install) {
        throw new IncusError('Capsule create carries a recipe its Blueprint volume does not accept.', 'CONFLICT', {
          operationId,
        })
      }
      return null
    }
    const volume = blueprint.blueprint.provisioning.volumes.find(candidate => candidate.name === requirement.volume)
    if (!install || install.digest !== requirement.digest || !volume) {
      throw new IncusError('Capsule create has no accepted recipe matching its Blueprint.', 'CONFLICT', {
        operationId,
      })
    }
    return {
      bundle: verifySeedRecipeBundle(install.files, requirement),
      directory: volume.mount_path,
    }
  }

  private async lockInput(
    tx: CapsuleTransaction<TDatabase>,
    operationId: string,
    requiredStatus: typeof CapsuleOperationStatus.ACCEPTED | typeof CapsuleOperationStatus.RUNNING,
  ) {
    const locked = await lockOperation<TDatabase>(
      tx,
      this.persistence.tables,
      operationId,
      CapsuleOperationType.CREATE,
    )
    const { operation, capsule } = locked
    if (
      operation.status !== requiredStatus ||
      operation.providerMutationStartedAt !== null ||
      operation.completedAt !== null ||
      operation.failedAt !== null ||
      operation.failureCode !== null ||
      operation.failureMessage !== null ||
      operation.failureDetails !== null ||
      (requiredStatus === CapsuleOperationStatus.ACCEPTED && operation.executionStartedAt !== null) ||
      (requiredStatus === CapsuleOperationStatus.RUNNING && operation.executionStartedAt === null)
    ) {
      throw new IncusError(
        'Capsule create operation is not eligible for this pre-provider execution boundary.',
        'CONFLICT',
        {
          operationId,
          requiredStatus,
          operationStatus: operation.status,
          providerIntentRecorded: operation.providerMutationStartedAt !== null,
        },
      )
    }
    if (capsule.lifecycleStatus !== 'provisioning') {
      throw new IncusError('Capsule is not eligible for create execution.', 'CONFLICT', {
        operationId,
        capsuleId: capsule.id,
        lifecycleStatus: capsule.lifecycleStatus,
      })
    }
    return locked
  }
}
