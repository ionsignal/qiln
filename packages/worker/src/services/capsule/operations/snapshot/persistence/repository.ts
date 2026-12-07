import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import {
  CapsuleOperationType,
  CapsuleSnapshotCreateReceiptSchema,
  GlobalError,
  type CapsulePersistence,
  type CapsuleTables,
  type CapsuleTransaction,
} from '@qiln/core/server'
import { ZodError } from 'zod'
import { IncusError, isUniqueConstraintViolation } from '../../../../../errors'
import { createFailureDetails, failureCodeFromUnknown } from '../../../failures'
import { lockCapsule, lockOperation, lockResources } from '../../../locks'
import { toJsonObject } from '../../../persistence/json'
import { readPins } from '../../../pins'
import { assertOperationReplayIdentity, toCapsuleOperationTransition, toCapsuleState } from '../../shared'
import { VersionedVolumeSnapshotPlanner } from '../versioned'
import type { PreviewGate } from '../../../routing/preview/gate'
import type {
  SnapshotAcceptance,
  SnapshotAcceptanceInput,
  SnapshotCommit,
  SnapshotExecution,
  SnapshotFailureInput,
  SnapshotResource,
  SnapshotTransition,
} from '../types'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'

type Operation = CapsuleTables['capsuleOperations']['$inferSelect']
type Capsule = CapsuleTables['capsules']['$inferSelect']

interface Locked {
  operation: Operation
  capsule: Capsule
}

interface Proven extends Locked {
  accounting: SnapshotResource[]
  execution: SnapshotExecution
}

const NONTERMINAL = ['accepted', 'running'] as const

function isNonterminal(status: Operation['status']): boolean {
  return status === 'accepted' || status === 'running'
}

function pristine(resource: SnapshotResource): boolean {
  return resource.failureCode === null && resource.failureMessage === null && resource.failureDetails === null
}

/**
 * Owns Create Snapshot transactions and immutable execution input.
 *
 * The capsule lock precedes every other lock. Provider work never runs inside
 * these transactions. Snapshot rows are inserted only by atomic commit.
 */
export class SnapshotRepository<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  private readonly planner = new VersionedVolumeSnapshotPlanner()

  constructor(
    private readonly persistence: CapsulePersistence<TDatabase, TTables>,
    private readonly previews: PreviewGate<TDatabase, TTables>,
  ) {}

  public async accept(input: SnapshotAcceptanceInput): Promise<SnapshotAcceptance> {
    const tables = this.persistence.tables
    try {
      return await this.persistence.db.transaction(async tx => {
        const capsule = await lockCapsule<TDatabase>(tx, tables, input.ownerId, input.capsuleId)
        const replay = await this.replay(tx, input, capsule)
        if (replay) {
          return replay
        }
        if (capsule.lifecycleStatus !== 'active' || capsule.runtimeStatus !== 'offline') {
          throw new IncusError('Create Snapshot requires an active, offline capsule.', 'CONFLICT', {
            capsuleId: capsule.id,
          })
        }
        await this.previews.assertWithdrawn(tx, input.ownerId, capsule.id)
        const [operation] = await tx
          .insert(tables.capsuleOperations)
          .values({
            ownerId: input.ownerId,
            actorType: input.actor.type,
            actorId: input.actor.id,
            capsuleId: capsule.id,
            type: CapsuleOperationType.SNAPSHOT_CREATE,
            status: 'accepted',
            idempotencyKey: input.idempotencyKey,
            requestHash: input.requestHash,
          })
          .returning()
        const plan = this.planner.create({
          operationId: operation.id,
          capsule,
          pins: readPins(capsule),
          resources: await lockResources<TDatabase>(tx, tables, capsule.id),
        })
        if (plan.versionedVolumes.length > 0) {
          await tx.insert(tables.capsuleSnapshotCreateResources).values(
            plan.versionedVolumes.map(volume => ({
              ...volume,
              operationId: operation.id,
              status: 'planned' as const,
            })),
          )
        }
        const [fenced] = await tx
          .update(tables.capsules)
          .set({ runtimeStatus: 'snapshotting', updatedAt: new Date() })
          .where(eq(tables.capsules.id, capsule.id))
          .returning()
        return {
          newlyAccepted: true,
          receipt: this.receipt(operation, false),
          ...this.transition(operation, fenced),
        }
      })
    } catch (error: unknown) {
      if (!isUniqueConstraintViolation(error)) {
        throw error
      }
      const replay = await this.persistence.db.transaction(async tx => {
        const capsule = await lockCapsule<TDatabase>(tx, tables, input.ownerId, input.capsuleId)
        return await this.replay(tx, input, capsule)
      })
      if (replay) {
        return replay
      }
      throw new IncusError('Create Snapshot conflicts with another durable capsule operation.', 'CONFLICT', {
        capsuleId: input.capsuleId,
      })
    }
  }

  public async claim(operationId: string): Promise<{
    execution: SnapshotExecution
    transition: SnapshotTransition
  }> {
    const operations = this.persistence.tables.capsuleOperations
    return await this.persistence.db.transaction(async tx => {
      const scope = await this.prove(tx, await this.lock(tx, operationId))
      if (scope.operation.status !== 'accepted' || scope.accounting.some(resource => resource.status !== 'planned')) {
        throw new IncusError('Create Snapshot cannot be claimed from its current state.', 'CONFLICT', {
          operationId,
        })
      }
      const now = new Date()
      const [running] = await tx
        .update(operations)
        .set({ status: 'running', executionStartedAt: now, updatedAt: now })
        .where(and(eq(operations.id, operationId), eq(operations.status, 'accepted')))
        .returning()
      if (!running) {
        throw new IncusError('Failed to claim Create Snapshot.', 'CONFLICT', {
          operationId,
        })
      }
      return {
        execution: scope.execution,
        transition: this.transition(running, scope.capsule),
      }
    })
  }

  /**
   * Commits the base provider fence and resource creation intent together.
   *
   * A provider request is permitted only after this transaction returns.
   */
  public async creating(operationId: string, volumeName: string): Promise<SnapshotResource> {
    const tables = this.persistence.tables
    return await this.persistence.db.transaction(async tx => {
      const scope = await this.prove(tx, await this.lock(tx, operationId))
      this.assertRunning(scope.operation)
      const resource = scope.accounting.find(candidate => candidate.blueprintVolumeName === volumeName)
      if (!resource || resource.status !== 'planned') {
        throw new IncusError('Snapshot resource is not in its accepted pre-provider state.', 'CONFLICT', {
          operationId,
          volumeName,
        })
      }
      if (scope.accounting.some(candidate => candidate.status !== 'planned' && candidate.status !== 'created')) {
        throw new IncusError('Snapshot creation is blocked by unresolved provider accounting.', 'CONFLICT', {
          operationId,
        })
      }
      const now = new Date()
      if (scope.operation.providerMutationStartedAt === null) {
        const [fenced] = await tx
          .update(tables.capsuleOperations)
          .set({ providerMutationStartedAt: now, updatedAt: now })
          .where(
            and(
              eq(tables.capsuleOperations.id, operationId),
              eq(tables.capsuleOperations.status, 'running'),
              isNull(tables.capsuleOperations.providerMutationStartedAt),
            ),
          )
          .returning({ id: tables.capsuleOperations.id })
        if (!fenced) {
          throw new IncusError('Failed to persist snapshot provider intent.', 'CONFLICT', {
            operationId,
          })
        }
      }
      const [creating] = await tx
        .update(tables.capsuleSnapshotCreateResources)
        .set({ status: 'creating', updatedAt: now })
        .where(
          and(
            eq(tables.capsuleSnapshotCreateResources.id, resource.id),
            eq(tables.capsuleSnapshotCreateResources.status, 'planned'),
          ),
        )
        .returning()
      if (!creating) {
        throw new IncusError('Failed to persist snapshot resource intent.', 'CONFLICT', {
          operationId,
          resourceId: resource.id,
        })
      }
      return creating
    })
  }

  public async created(operationId: string, resourceId: string): Promise<SnapshotResource> {
    return await this.resourceTransition(operationId, resourceId, 'creating', 'created')
  }

  public async deleting(operationId: string, resourceId: string): Promise<SnapshotResource> {
    return await this.resourceTransition(operationId, resourceId, 'created', 'deleting')
  }

  public async deleted(
    operationId: string,
    resourceId: string,
    status: 'deleted' | 'missing',
  ): Promise<SnapshotResource> {
    return await this.resourceTransition(operationId, resourceId, 'deleting', status)
  }

  public async resourceError(operationId: string, resourceId: string, error: unknown): Promise<void> {
    const resources = this.persistence.tables.capsuleSnapshotCreateResources
    await this.persistence.db.transaction(async tx => {
      const scope = await this.prove(tx, await this.lock(tx, operationId))
      this.assertRunning(scope.operation)
      const resource = scope.accounting.find(candidate => candidate.id === resourceId)
      if (
        scope.operation.providerMutationStartedAt === null ||
        !resource ||
        (resource.status !== 'creating' && resource.status !== 'deleting')
      ) {
        throw new IncusError('Snapshot resource cannot record a provider failure from its current state.', 'CONFLICT', {
          operationId,
          resourceId,
        })
      }
      const details = createFailureDetails(error, { operationId, resourceId }) ?? {}
      const [updated] = await tx
        .update(resources)
        .set({
          status: 'error',
          failureCode: failureCodeFromUnknown(error),
          failureMessage: 'Snapshot provider outcome is uncertain.',
          failureDetails: toJsonObject(details, 'snapshot resource failure'),
          updatedAt: new Date(),
        })
        .where(and(eq(resources.id, resourceId), eq(resources.status, resource.status)))
        .returning({ id: resources.id })
      if (!updated) {
        throw new IncusError('Failed to persist snapshot resource failure.', 'CONFLICT', {
          operationId,
          resourceId,
        })
      }
    })
  }

  public async resources(operationId: string): Promise<SnapshotResource[]> {
    return await this.persistence.db.transaction(async tx => {
      const scope = await this.prove(tx, await this.lock(tx, operationId))
      this.assertRunning(scope.operation)
      return scope.accounting
    })
  }

  public async commit(operationId: string): Promise<SnapshotCommit> {
    const tables = this.persistence.tables
    return await this.persistence.db.transaction(async tx => {
      const scope = await this.prove(tx, await this.lock(tx, operationId))
      this.assertRunning(scope.operation)
      if (scope.accounting.some(resource => resource.status !== 'created' || !pristine(resource))) {
        throw new IncusError('Snapshot does not have complete successful versioned-volume evidence.', 'CONFLICT', {
          operationId,
        })
      }
      const now = new Date()
      const [snapshot] = await tx
        .insert(tables.capsuleSnapshots)
        .values({
          capsuleId: scope.capsule.id,
          createdByOperationId: operationId,
          createdAt: now,
        })
        .returning({ id: tables.capsuleSnapshots.id })
      if (scope.accounting.length > 0) {
        await tx.insert(tables.capsuleSnapshotResourceReferences).values(
          scope.accounting.map(resource => ({
            snapshotId: snapshot.id,
            sourceResourceId: resource.sourceResourceId,
            createResourceId: resource.id,
            provider: resource.provider,
            kind: resource.kind,
            blueprintVolumeName: resource.blueprintVolumeName,
            project: resource.project,
            pool: resource.pool,
            sourceVolume: resource.sourceVolume,
            snapshotName: resource.snapshotName,
          })),
        )
      }
      const [completed] = await tx
        .update(tables.capsuleOperations)
        .set({ status: 'completed', completedAt: now, updatedAt: now })
        .where(and(eq(tables.capsuleOperations.id, operationId), eq(tables.capsuleOperations.status, 'running')))
        .returning()
      if (!completed) {
        throw new IncusError('Failed to atomically complete Create Snapshot.', 'CONFLICT', {
          operationId,
        })
      }
      return {
        snapshotId: snapshot.id,
        ...this.transition(completed, await this.restoreOffline(tx, scope.capsule, now)),
      }
    })
  }

  /**
   * Restores accepted offline state only when the ledger remains consistent,
   * provider accounting is safe, and no live runtime uncertainty contradicts
   * it.
   *
   * Compensation proves snapshot removal, not source runtime state. Abandonment
   * can use untouched accounting only and never authorizes compensation.
   */
  public async fail(input: SnapshotFailureInput): Promise<SnapshotTransition | null> {
    const { operationId, error } = input
    const tables = this.persistence.tables
    return await this.persistence.db.transaction(async tx => {
      const locked = await this.lock(tx, operationId)
      if (!isNonterminal(locked.operation.status)) {
        return null
      }
      let proven: Proven | null = null
      let evidenceError: unknown
      try {
        proven = await this.prove(tx, locked)
      } catch (validationError: unknown) {
        if (
          !(validationError instanceof IncusError) &&
          !(validationError instanceof GlobalError) &&
          !(validationError instanceof ZodError)
        ) {
          throw validationError
        }
        evidenceError = validationError
      }
      const untouched =
        proven !== null &&
        proven.operation.providerMutationStartedAt === null &&
        proven.accounting.every(resource => resource.status === 'planned' && pristine(resource))
      const compensated =
        input.origin === 'live' &&
        input.compensated &&
        proven !== null &&
        proven.operation.providerMutationStartedAt !== null &&
        proven.accounting.some(resource => resource.status === 'deleted' || resource.status === 'missing') &&
        proven.accounting.every(
          resource =>
            (resource.status === 'planned' || resource.status === 'deleted' || resource.status === 'missing') &&
            pristine(resource),
        )
      const runtimeSafe =
        input.origin === 'abandoned'
          ? untouched
          : input.runtime === 'offline' || (input.runtime === 'unobserved' && untouched)
      const finalizationUncertain = input.origin === 'live' && input.finalizationAttempted
      const safe = (untouched || compensated) && runtimeSafe && !finalizationUncertain
      const now = new Date()
      const details =
        createFailureDetails(error, {
          operationId,
          origin: input.origin,
          runtimeEvidence: input.origin === 'live' ? input.runtime : 'unobserved',
          runtimeSafe,
          finalizationUncertain,
          compensationReported: input.origin === 'live' && input.compensated,
          compensationProven: compensated,
          classification: safe
            ? untouched
              ? 'pre_provider_snapshot_failure'
              : 'compensated_snapshot_failure'
            : 'snapshot_cleanup_required',
          evidenceError:
            evidenceError instanceof Error
              ? {
                  name: evidenceError.name,
                  message: evidenceError.message,
                }
              : null,
        }) ?? {}
      const [operation] = await tx
        .update(tables.capsuleOperations)
        .set({
          status: safe ? 'failed' : 'cleanup_required',
          failedAt: now,
          failureCode: failureCodeFromUnknown(error),
          failureMessage: safe ? 'Create Snapshot failed.' : 'Create Snapshot requires manual cleanup and inspection.',
          failureDetails: toJsonObject(details, 'Create Snapshot failure'),
          updatedAt: now,
        })
        .where(and(eq(tables.capsuleOperations.id, operationId), inArray(tables.capsuleOperations.status, NONTERMINAL)))
        .returning()
      if (!operation) {
        throw new IncusError('Failed to classify Create Snapshot.', 'CONFLICT', {
          operationId,
        })
      }
      if (safe && proven) {
        return this.transition(operation, await this.restoreOffline(tx, proven.capsule, now))
      }
      const [capsule] = await tx
        .update(tables.capsules)
        .set({ lifecycleStatus: 'cleanup_required', runtimeStatus: null, runtimeIp: null, updatedAt: now })
        .where(eq(tables.capsules.id, locked.capsule.id))
        .returning()
      return this.transition(operation, capsule)
    })
  }

  private async resourceTransition(
    operationId: string,
    resourceId: string,
    expected: SnapshotResource['status'],
    status: SnapshotResource['status'],
  ): Promise<SnapshotResource> {
    const resources = this.persistence.tables.capsuleSnapshotCreateResources
    return await this.persistence.db.transaction(async tx => {
      const scope = await this.prove(tx, await this.lock(tx, operationId))
      this.assertRunning(scope.operation)
      const resource = scope.accounting.find(candidate => candidate.id === resourceId)
      if (
        scope.operation.providerMutationStartedAt === null ||
        !resource ||
        resource.status !== expected ||
        !pristine(resource)
      ) {
        throw new IncusError('Snapshot resource transition lacks valid operation and provider evidence.', 'CONFLICT', {
          operationId,
          resourceId,
          expected,
          status,
        })
      }
      const [updated] = await tx
        .update(resources)
        .set({ status, updatedAt: new Date() })
        .where(and(eq(resources.id, resourceId), eq(resources.status, expected)))
        .returning()
      if (!updated) {
        throw new IncusError('Failed to persist snapshot resource outcome.', 'CONFLICT', {
          operationId,
          resourceId,
        })
      }
      return updated
    })
  }

  private lock(tx: CapsuleTransaction<TDatabase>, operationId: string): Promise<Locked> {
    return lockOperation<TDatabase>(tx, this.persistence.tables, operationId, CapsuleOperationType.SNAPSHOT_CREATE)
  }

  /**
   * Re-derives the complete accepted plan from locked durable evidence. Nothing
   * about a prior request payload or process-local state is trusted.
   */
  private async prove(tx: CapsuleTransaction<TDatabase>, locked: Locked): Promise<Proven> {
    const { operation, capsule } = locked
    this.assertLedger(operation)
    if (capsule.lifecycleStatus !== 'active' || capsule.runtimeStatus !== 'snapshotting') {
      throw new IncusError('Create Snapshot no longer has an intact fenced capsule.', 'CONFLICT', {
        operationId: operation.id,
      })
    }
    await this.previews.assertWithdrawn(tx, operation.ownerId, capsule.id)
    const pins = readPins(capsule)
    const plan = this.planner.create({
      operationId: operation.id,
      capsule,
      pins,
      resources: await lockResources<TDatabase>(tx, this.persistence.tables, capsule.id),
    })
    const table = this.persistence.tables.capsuleSnapshotCreateResources
    const accounting = await tx
      .select()
      .from(table)
      .where(eq(table.operationId, operation.id))
      .orderBy(asc(table.blueprintVolumeName), asc(table.id))
      .for('update')
    this.planner.assertResources(operation.id, plan, accounting)
    const intent = operation.providerMutationStartedAt !== null
    if (
      (accounting.length === 0 && intent) ||
      (!intent && accounting.some(resource => resource.status !== 'planned' || !pristine(resource)))
    ) {
      throw new IncusError('Snapshot provider intent contradicts its versioned-volume accounting.', 'CONFLICT', {
        operationId: operation.id,
        resourceCount: accounting.length,
        providerIntentRecorded: intent,
      })
    }
    return {
      ...locked,
      accounting,
      execution: {
        operationId: operation.id,
        ownerId: operation.ownerId,
        capsuleId: operation.capsuleId,
        rootfsImagePin: pins.rootfsImagePin,
        plan,
      },
    }
  }

  private async restoreOffline(tx: CapsuleTransaction<TDatabase>, capsule: Capsule, now: Date): Promise<Capsule> {
    const capsules = this.persistence.tables.capsules
    const [offline] = await tx
      .update(capsules)
      .set({ runtimeStatus: 'offline', runtimeIp: null, updatedAt: now })
      .where(and(eq(capsules.id, capsule.id), eq(capsules.runtimeStatus, 'snapshotting')))
      .returning()
    if (!offline) {
      throw new IncusError('Failed to restore the fenced capsule to offline.', 'CONFLICT', {
        capsuleId: capsule.id,
      })
    }
    return offline
  }

  private async replay(
    tx: CapsuleTransaction<TDatabase>,
    input: SnapshotAcceptanceInput,
    capsule: Capsule,
  ): Promise<SnapshotAcceptance | null> {
    const operations = this.persistence.tables.capsuleOperations
    const [operation] = await tx
      .select()
      .from(operations)
      .where(and(eq(operations.ownerId, input.ownerId), eq(operations.idempotencyKey, input.idempotencyKey)))
      .limit(1)
    if (!operation) {
      return null
    }
    assertOperationReplayIdentity(
      {
        id: operation.id,
        type: operation.type,
        requestHash: operation.requestHash,
        actor: { type: operation.actorType, id: operation.actorId },
      },
      {
        operationType: CapsuleOperationType.SNAPSHOT_CREATE,
        actor: input.actor,
        requestHash: input.requestHash,
        requestDescription: 'Create Snapshot',
      },
    )
    if (operation.capsuleId !== capsule.id) {
      throw new IncusError('Create Snapshot replay belongs to another capsule.', 'CONFLICT')
    }
    return {
      newlyAccepted: false,
      receipt: this.receipt(operation, true),
      ...this.transition(operation, capsule),
    }
  }

  /**
   * Claim and failure classification share the same nonterminal ledger proof.
   * Contradictory terminal evidence cannot authorize execution or restoration.
   */
  private assertLedger(operation: Operation): void {
    if (
      !isNonterminal(operation.status) ||
      operation.completedAt !== null ||
      operation.failedAt !== null ||
      operation.failureCode !== null ||
      operation.failureMessage !== null ||
      operation.failureDetails !== null ||
      (operation.status === 'accepted' &&
        (operation.executionStartedAt !== null || operation.providerMutationStartedAt !== null)) ||
      (operation.status === 'running' && operation.executionStartedAt === null)
    ) {
      throw new IncusError('Create Snapshot contains contradictory operation evidence.', 'CONFLICT', {
        operationId: operation.id,
        operationStatus: operation.status,
      })
    }
  }

  private assertRunning(operation: Operation): void {
    if (operation.status !== 'running') {
      throw new IncusError('Create Snapshot is not eligible for execution.', 'CONFLICT', {
        operationId: operation.id,
      })
    }
  }

  private receipt(operation: Operation, replayed: boolean) {
    return CapsuleSnapshotCreateReceiptSchema.parse({
      operationId: operation.id,
      operationType: CapsuleOperationType.SNAPSHOT_CREATE,
      operationStatus: operation.status,
      capsuleId: operation.capsuleId,
      replayed,
    })
  }

  private transition(operation: Operation, capsule: Capsule): SnapshotTransition {
    return {
      operation: toCapsuleOperationTransition({
        ownerId: operation.ownerId,
        operationId: operation.id,
        operationType: CapsuleOperationType.SNAPSHOT_CREATE,
        operationStatus: operation.status,
        capsuleId: operation.capsuleId,
      }),
      capsule: toCapsuleState(capsule),
    }
  }
}
