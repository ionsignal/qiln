import { and, eq, inArray, isNull, notInArray } from 'drizzle-orm'
import {
  CapsuleDestroyReceiptSchema,
  CapsuleOperationType,
  type CapsulePersistence,
  type CapsuleTables,
  type CapsuleTransaction,
} from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { IncusError, isUniqueConstraintViolation } from '../../../../../errors'
import { createFailureDetails, failureCodeFromUnknown, failureMessageFromUnknown } from '../../../failures'
import { lockCapsule, lockOperation } from '../../../locks'
import { releaseGpus } from '../../../placement'
import { toJsonObject } from '../../../persistence/json'
import { assertOperationReplayIdentity, toCapsuleOperationTransition, toCapsuleState } from '../../shared'
import { targetDigest } from './targets'
import type { PreviewGate } from '../../../routing/preview/gate'
import type { DestroyPlanner } from '../plan'
import type { DestroyTargetState, DestroyTargets } from './targets'
import type {
  AcceptDestroyCapsuleOperationInput,
  DestroyCapsule,
  DestroyCapsuleRepositoryResult,
  DestroyCapsuleTerminalResult,
  DestroyExecution,
  DestroyOperation,
} from '../types'

interface Locked {
  operation: DestroyOperation
  capsule: DestroyCapsule
}

/**
 * Each attempt owns its target plan, access evidence, and deletion outcomes.
 * Historical resource accounting remains untouched.
 *
 * Retirement is conservative availability state. Failure never automatically
 * makes a retired snapshot usable again.
 *
 * Completion releases the capsule's GPU assignments. Every other outcome keeps
 * them, because only a completed destroy proves the capsule's devices idle.
 */
export class DestroyCapsuleOperationRepository<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(
    private readonly persistence: CapsulePersistence<TDatabase, TTables>,
    private readonly planner: DestroyPlanner<TDatabase, TTables>,
    private readonly targets: DestroyTargets<TDatabase, TTables>,
    private readonly previews: PreviewGate<TDatabase, TTables>,
  ) {}

  public async acceptOrReplay(input: AcceptDestroyCapsuleOperationInput): Promise<DestroyCapsuleRepositoryResult> {
    const accept = async (): Promise<DestroyCapsuleRepositoryResult> => {
      return await this.persistence.db.transaction(async tx => {
        const t = this.persistence.tables
        const capsule = await lockCapsule<TDatabase>(tx, t, input.ownerId, input.capsuleId)
        const replay = await this.replay(tx, input, capsule)
        if (replay) {
          return replay
        }
        const [active] = await tx
          .select({ id: t.capsuleOperations.id })
          .from(t.capsuleOperations)
          .where(
            and(
              eq(t.capsuleOperations.capsuleId, capsule.id),
              inArray(t.capsuleOperations.status, ['accepted', 'running']),
            ),
          )
          .limit(1)
        if (active) {
          throw new IncusError('Capsule already has a nonterminal operation.', 'CONFLICT')
        }
        if (capsule.lifecycleStatus === 'destroyed' || capsule.destroyedAt !== null) {
          throw new IncusError('Destroyed capsules cannot be destroyed again.', 'CONFLICT')
        }
        await this.assertNoLiveForks(tx, capsule.id)
        if (!input.force) {
          if (capsule.lifecycleStatus !== 'active' || capsule.runtimeStatus !== 'offline') {
            throw new IncusError('Normal destroy requires an active, offline capsule.', 'CONFLICT')
          }
          await this.previews.assertWithdrawn(tx, input.ownerId, capsule.id)
        }
        const now = new Date()
        const [operation] = await tx
          .insert(t.capsuleOperations)
          .values({
            ownerId: input.ownerId,
            actorType: input.actor.type,
            actorId: input.actor.id,
            capsuleId: capsule.id,
            type: 'destroy',
            status: 'accepted',
            idempotencyKey: input.idempotencyKey,
            requestHash: input.requestHash,
            destroyForce: input.force,
            destroyForceReason: input.force ? input.reason : null,
            destroyForceAcknowledged: input.force,
            acceptedAt: now,
            createdAt: now,
            updatedAt: now,
          })
          .returning()
        if (!operation) {
          throw new IncusError('Failed to accept capsule destroy.', 'API_ERROR')
        }
        this.assertForce(operation)
        const [destroying] = await tx
          .update(t.capsules)
          .set({ lifecycleStatus: 'destroying', runtimeStatus: null, runtimeIp: null, updatedAt: now })
          .where(eq(t.capsules.id, capsule.id))
          .returning()
        if (!destroying) {
          throw new IncusError('Failed to fence the capsule for destroy.', 'CONFLICT')
        }
        return this.result({ operation, capsule: destroying }, true)
      })
    }
    try {
      return await accept()
    } catch (error: unknown) {
      if (!isUniqueConstraintViolation(error)) {
        throw error
      }
      return await this.persistence.db.transaction(async tx => {
        const capsule = await lockCapsule<TDatabase>(tx, this.persistence.tables, input.ownerId, input.capsuleId)
        const replay = await this.replay(tx, input, capsule)
        if (!replay) {
          throw new IncusError('Destroy conflicts with another durable capsule operation.', 'CONFLICT')
        }
        return replay
      })
    }
  }

  public async claim(operationId: string): Promise<DestroyCapsuleTerminalResult['operation']> {
    return await this.persistence.db.transaction(async tx => {
      const locked = await this.lock(tx, operationId)
      this.assertExecution(locked, 'accepted')
      const operations = this.persistence.tables.capsuleOperations
      const now = new Date()
      const [operation] = await tx
        .update(operations)
        .set({ status: 'running', executionStartedAt: now, updatedAt: now })
        .where(and(eq(operations.id, operationId), eq(operations.status, 'accepted')))
        .returning()
      if (!operation) {
        throw new IncusError('Destroy could not be claimed.', 'CONFLICT')
      }
      return this.terminal({ ...locked, operation }).operation
    })
  }

  /**
   * Planning and target persistence precede retirement and all external work. A
   * crash between these transactions is classified, never resumed.
   */
  public async prepare(operationId: string): Promise<DestroyExecution> {
    const plan = await this.persistence.db.transaction(async tx => {
      const locked = await this.lock(tx, operationId)
      this.assertExecution(locked, 'running')
      if (locked.operation.providerMutationStartedAt !== null) {
        throw new IncusError('Destroy planning cannot resume after provider intent.', 'CONFLICT')
      }
      return await this.planner.build(tx, locked.operation, locked.capsule)
    })
    await this.targets.plan(operationId, plan.document)
    const state = await this.persistence.db.transaction(async tx => {
      const locked = await this.lock(tx, operationId)
      this.assertExecution(locked, 'running')
      const state = await this.targets.load(tx, locked.operation, locked.capsule)
      if (state.operation.providerMutationStartedAt !== null) {
        throw new IncusError('Destroy retirement must precede provider intent.', 'CONFLICT')
      }
      const t = this.persistence.tables
      const now = new Date()
      await tx
        .update(t.capsuleSnapshots)
        .set({
          retiredAt: now,
          retiredByOperationId: operationId,
        })
        .where(and(eq(t.capsuleSnapshots.capsuleId, locked.capsule.id), isNull(t.capsuleSnapshots.retiredAt)))
      await tx
        .update(t.capsulePreviews)
        .set({
          withdrawalRequestedAt: now,
          updatedAt: now,
        })
        .where(and(eq(t.capsulePreviews.capsuleId, locked.capsule.id), isNull(t.capsulePreviews.withdrawalRequestedAt)))
      return state
    })
    const byDigest = new Map(state.targets.map(target => [target.targetDigest, target]))
    const ordered = plan.ordered.map(resource => {
      const target = byDigest.get(targetDigest(resource.target))
      if (!target) {
        throw new IncusError('Destroy execution order does not match its persisted target plan.', 'CONFLICT')
      }
      return target
    })
    return {
      operationId,
      ownerId: state.operation.ownerId,
      capsuleId: state.operation.capsuleId,
      force: state.operation.destroyForce,
      targets: ordered,
    }
  }

  public async fence(operationId: string): Promise<void> {
    await this.persistence.db.transaction(async tx => {
      const locked = await this.lock(tx, operationId)
      this.assertExecution(locked, 'running')
      this.assertAccessRevoked(await this.targets.load(tx, locked.operation, locked.capsule))
      const operations = this.persistence.tables.capsuleOperations
      const now = new Date()
      const [updated] = await tx
        .update(operations)
        .set({ providerMutationStartedAt: now, updatedAt: now })
        .where(and(eq(operations.id, operationId), isNull(operations.providerMutationStartedAt)))
        .returning({ id: operations.id })
      if (!updated) {
        throw new IncusError('Destroy provider intent was already recorded.', 'CONFLICT')
      }
    })
  }

  /**
   * Clears derived preview state only after every planned route obligation has
   * a confirmed terminal outcome.
   */
  public async withdrawn(operationId: string): Promise<void> {
    await this.persistence.db.transaction(async tx => {
      const locked = await this.lock(tx, operationId)
      this.assertExecution(locked, 'running')
      const state = await this.targets.load(tx, locked.operation, locked.capsule)
      this.assertAccessRevoked(state)
      if (
        state.targets.some(
          target => target.target.kind === 'route' && target.status !== 'absent' && target.status !== 'deleted',
        )
      ) {
        throw new IncusError('Destroy ingress withdrawal remains unresolved.', 'CONFLICT')
      }
      const previews = this.persistence.tables.capsulePreviews
      const now = new Date()
      await tx
        .update(previews)
        .set({
          status: 'inactive',
          withdrawalRequestedAt: now,
          currentRuntimeIp: null,
          currentConfigurationDigest: null,
          currentConfiguration: null,
          pendingRuntimeIp: null,
          pendingConfigurationDigest: null,
          pendingConfiguration: null,
          applyIntentAt: null,
          appliedAt: null,
          verificationIntentAt: null,
          verificationEvidence: null,
          verifiedAt: null,
          removeIntentAt: null,
          failureCode: null,
          failureMessage: null,
          failureDetails: null,
          failureAt: null,
          updatedAt: now,
        })
        .where(eq(previews.capsuleId, locked.capsule.id))
    })
  }

  public async complete(operationId: string): Promise<DestroyCapsuleTerminalResult> {
    return await this.persistence.db.transaction(async tx => {
      const locked = await this.lock(tx, operationId)
      this.assertExecution(locked, 'running')
      const state = await this.targets.load(tx, locked.operation, locked.capsule)
      this.assertAccessRevoked(state)
      if (state.targets.some(target => target.status !== 'absent' && target.status !== 'deleted')) {
        throw new IncusError('Destroy has unresolved provider obligations.', 'CONFLICT')
      }
      if (
        state.targets.some(target => target.status === 'deleted') &&
        locked.operation.providerMutationStartedAt === null
      ) {
        throw new IncusError('Destroy deletion outcomes lack this attempt’s provider fence.', 'CONFLICT')
      }
      const t = this.persistence.tables
      const previews = await tx
        .select()
        .from(t.capsulePreviews)
        .where(eq(t.capsulePreviews.capsuleId, locked.capsule.id))
        .for('update')
      const [usableSnapshot] = await tx
        .select({ id: t.capsuleSnapshots.id })
        .from(t.capsuleSnapshots)
        .where(and(eq(t.capsuleSnapshots.capsuleId, locked.capsule.id), isNull(t.capsuleSnapshots.retiredAt)))
        .limit(1)
      if (previews.some(preview => preview.status !== 'inactive') || usableSnapshot) {
        throw new IncusError('Destroy ingress or snapshot retirement is incomplete.', 'CONFLICT')
      }
      const now = new Date()
      const [operation] = await tx
        .update(t.capsuleOperations)
        .set({ status: 'completed', completedAt: now, updatedAt: now })
        .where(and(eq(t.capsuleOperations.id, operationId), eq(t.capsuleOperations.status, 'running')))
        .returning()
      const [capsule] = await tx
        .update(t.capsules)
        .set({ lifecycleStatus: 'destroyed', destroyedAt: now, updatedAt: now })
        .where(eq(t.capsules.id, locked.capsule.id))
        .returning()
      if (!operation || !capsule) {
        throw new IncusError('Destroy completion did not update its complete aggregate.', 'CONFLICT')
      }
      await releaseGpus(tx, t, capsule.id)
      return this.terminal({ operation, capsule })
    })
  }

  public async classifyExecutionFailure(
    operationId: string,
    error: unknown,
    context: Record<string, unknown>,
  ): Promise<DestroyCapsuleTerminalResult | null> {
    return await this.classify(operationId, error, context)
  }

  public async classifyAbandoned(operationId: string): Promise<DestroyCapsuleTerminalResult | null> {
    return await this.classify(
      operationId,
      new IncusError('Destroy was abandoned by a previous Worker process.', 'API_ERROR'),
      { phase: 'startup_abandoned_operation_classification', policy: 'never_resume_destroy' },
    )
  }

  /**
   * A destroy that never planned or reached a provider restores the offline
   * capsule it fenced. Every other nonterminal outcome requires cleanup.
   */
  private async classify(
    operationId: string,
    error: unknown,
    context: Record<string, unknown>,
  ): Promise<DestroyCapsuleTerminalResult | null> {
    return await this.persistence.db.transaction(async tx => {
      const locked = await this.lock(tx, operationId)
      if (locked.operation.status !== 'accepted' && locked.operation.status !== 'running') {
        return null
      }
      const t = this.persistence.tables
      const [plan] = await tx
        .select({ operationId: t.capsuleDestroyOperations.operationId })
        .from(t.capsuleDestroyOperations)
        .where(eq(t.capsuleDestroyOperations.operationId, operationId))
        .limit(1)
      const restore =
        !locked.operation.destroyForce &&
        locked.operation.providerMutationStartedAt === null &&
        plan === undefined &&
        locked.capsule.lifecycleStatus === 'destroying'
      const now = new Date()
      const details =
        createFailureDetails(error, {
          ...context,
          force: locked.operation.destroyForce,
          providerIntentRecorded: locked.operation.providerMutationStartedAt !== null,
          classification: restore ? 'safe_pre_provider_failure' : 'cleanup_required',
        }) ?? {}
      await tx
        .update(t.capsuleDestroyResources)
        .set({ status: 'unresolved', verifiedAt: null, updatedAt: now })
        .where(
          and(
            eq(t.capsuleDestroyResources.operationId, operationId),
            inArray(t.capsuleDestroyResources.status, ['planned', 'deleting']),
          ),
        )
      const [operation] = await tx
        .update(t.capsuleOperations)
        .set({
          status: restore ? 'failed' : 'cleanup_required',
          completedAt: null,
          failedAt: now,
          failureCode: failureCodeFromUnknown(error),
          failureMessage: failureMessageFromUnknown(error),
          failureDetails: toJsonObject(details, 'destroy failure'),
          updatedAt: now,
        })
        .where(eq(t.capsuleOperations.id, operationId))
        .returning()
      if (!operation) {
        throw new IncusError('Destroy failure could not be persisted.', 'CONFLICT')
      }
      let capsule = locked.capsule
      if (capsule.lifecycleStatus !== 'destroyed') {
        const [updated] = await tx
          .update(t.capsules)
          .set(
            restore
              ? { lifecycleStatus: 'active' as const, runtimeStatus: 'offline' as const, runtimeIp: null, updatedAt: now }
              : { lifecycleStatus: 'cleanup_required' as const, runtimeStatus: null, runtimeIp: null, updatedAt: now },
          )
          .where(eq(t.capsules.id, capsule.id))
          .returning()
        if (!updated) {
          throw new IncusError('Destroy failure could not fence the capsule.', 'CONFLICT')
        }
        capsule = updated
      }
      return this.terminal({ operation, capsule })
    })
  }

  /**
   * A fork clones from this capsule's snapshot volumes, so those snapshots must
   * outlive every live fork, for normal and force destroy alike. Fork admission
   * takes the same capsule lock, which serializes it with this check.
   */
  private async assertNoLiveForks(tx: CapsuleTransaction<TDatabase>, capsuleId: string): Promise<void> {
    const { capsuleForks, capsuleSnapshots, capsules } = this.persistence.tables
    const [fork] = await tx
      .select({ id: capsules.id })
      .from(capsuleForks)
      .innerJoin(capsuleSnapshots, eq(capsuleSnapshots.id, capsuleForks.originSnapshotId))
      .innerJoin(capsules, eq(capsules.id, capsuleForks.capsuleId))
      .where(
        and(
          eq(capsuleSnapshots.capsuleId, capsuleId),
          notInArray(capsules.lifecycleStatus, ['destroyed', 'creation_failed']),
        ),
      )
      .limit(1)
    if (fork) {
      throw new IncusError('Capsule snapshots have live forks. Destroy the forks first.', 'CONFLICT', {
        capsuleId,
        forkCapsuleId: fork.id,
      })
    }
  }

  private assertAccessRevoked({ plan }: DestroyTargetState): void {
    if (plan.sshRevocation === null || plan.sshRevokedAt === null) {
      throw new IncusError('Destroy requires this attempt’s SSH revocation evidence.', 'CONFLICT')
    }
  }

  private assertExecution({ operation, capsule }: Locked, status: 'accepted' | 'running'): void {
    this.assertForce(operation)
    if (
      operation.status !== status ||
      operation.completedAt !== null ||
      operation.failedAt !== null ||
      operation.failureCode !== null ||
      operation.failureMessage !== null ||
      operation.failureDetails !== null ||
      (status === 'accepted' &&
        (operation.executionStartedAt !== null || operation.providerMutationStartedAt !== null)) ||
      (status === 'running' && operation.executionStartedAt === null) ||
      capsule.lifecycleStatus !== 'destroying' ||
      capsule.destroyedAt !== null
    ) {
      throw new IncusError('Destroy does not match its current execution fence.', 'CONFLICT')
    }
  }

  private assertForce(operation: DestroyOperation): void {
    if (!operation.destroyForce) {
      if (operation.destroyForceReason !== null || operation.destroyForceAcknowledged) {
        throw new IncusError('Normal destroy contains force-only evidence.', 'CONFLICT')
      }
      return
    }
    const reason = operation.destroyForceReason
    if (
      operation.actorType !== 'user' ||
      !operation.destroyForceAcknowledged ||
      reason === null ||
      reason.length < 1 ||
      reason.length > 2000 ||
      reason !== reason.trim()
    ) {
      throw new IncusError('Force destroy lacks valid persisted user-authored confirmation.', 'CONFLICT')
    }
  }

  private lock(tx: CapsuleTransaction<TDatabase>, operationId: string): Promise<Locked> {
    return lockOperation<TDatabase>(tx, this.persistence.tables, operationId, CapsuleOperationType.DESTROY)
  }

  private async replay(
    tx: CapsuleTransaction<TDatabase>,
    input: AcceptDestroyCapsuleOperationInput,
    capsule: DestroyCapsule,
  ): Promise<DestroyCapsuleRepositoryResult | null> {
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
        operationType: 'destroy',
        actor: input.actor,
        requestHash: input.requestHash,
        requestDescription: 'capsule destroy',
      },
    )
    if (operation.capsuleId !== capsule.id) {
      throw new IncusError('Destroy replay belongs to another capsule.', 'CONFLICT')
    }
    return this.result({ operation, capsule }, false)
  }

  private result(locked: Locked, newlyAccepted: boolean): DestroyCapsuleRepositoryResult {
    return {
      ...this.terminal(locked),
      newlyAccepted,
      receipt: CapsuleDestroyReceiptSchema.parse({
        operationId: locked.operation.id,
        operationType: 'destroy',
        operationStatus: locked.operation.status,
        capsuleId: locked.operation.capsuleId,
        replayed: !newlyAccepted,
      }),
    }
  }

  private terminal({ operation, capsule }: Locked): DestroyCapsuleTerminalResult {
    return {
      operation: toCapsuleOperationTransition({
        ownerId: operation.ownerId,
        operationId: operation.id,
        operationType: 'destroy',
        operationStatus: operation.status,
        capsuleId: operation.capsuleId,
      }),
      capsule: toCapsuleState(capsule),
    }
  }
}
