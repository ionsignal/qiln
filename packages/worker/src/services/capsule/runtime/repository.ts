import { and, asc, eq, inArray, notExists } from 'drizzle-orm'
import {
  CapsuleOperationStatus,
  type CapsulePersistence,
  type CapsuleTables,
  type CapsuleTransaction,
} from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { IncusError } from '../../../errors'
import { createFailureDetails, failureCodeFromUnknown, failureMessageFromUnknown } from '../failures'
import { lockCapsule } from '../locks'
import { toCapsuleState } from '../operations/shared'
import { toJsonObject } from '../persistence/json'
import { releaseGpus } from '../placement'
import type {
  ConfirmedRuntimeInput,
  RuntimeErrorInput,
  RuntimeReconciliationCandidate,
  RuntimeStateResult,
} from './types'

const RECONCILIATION_STATUSES = ['offline', 'starting', 'online', 'stopping', 'error'] as const
const NONTERMINAL_OPERATION_STATUSES = [CapsuleOperationStatus.ACCEPTED, CapsuleOperationStatus.RUNNING] as const

/**
 * Persistence for observation-only runtime reconciliation.
 *
 * Start and stop transitions belong to their durable operation repository.
 * Reconciliation writes are allowed only when no accepted or running capsule
 * operation owns the aggregate.
 */
export class CapsuleRuntimeRepository<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(private readonly persistence: CapsulePersistence<TDatabase, TTables>) {}

  /**
   * The query-level operation exclusion avoids unnecessary provider reads. Each
   * subsequent write repeats this fence after locking the capsule.
   */
  public async listReconciliationCandidates(): Promise<RuntimeReconciliationCandidate[]> {
    const db = this.persistence.db
    const { capsules, capsuleOperations } = this.persistence.tables
    const rows = await db
      .select({
        id: capsules.id,
        ownerId: capsules.ownerId,
        runtimeStatus: capsules.runtimeStatus,
      })
      .from(capsules)
      .where(
        and(
          eq(capsules.lifecycleStatus, 'active'),
          inArray(capsules.runtimeStatus, RECONCILIATION_STATUSES),
          notExists(
            db
              .select({ id: capsuleOperations.id })
              .from(capsuleOperations)
              .where(
                and(
                  eq(capsuleOperations.capsuleId, capsules.id),
                  inArray(capsuleOperations.status, NONTERMINAL_OPERATION_STATUSES),
                ),
              ),
          ),
        ),
      )
      .orderBy(asc(capsules.ownerId), asc(capsules.id))
    return rows.flatMap(({ runtimeStatus, ...row }) => (runtimeStatus === null ? [] : [{ ...row, runtimeStatus }]))
  }

  /**
   * A confirmed offline observation is the only reconciliation outcome that
   * proves the capsule's GPUs are idle, so it releases them.
   */
  public async recordConfirmed(input: ConfirmedRuntimeInput): Promise<RuntimeStateResult> {
    const capsules = this.persistence.tables.capsules
    return await this.persistence.db.transaction(async tx => {
      const capsule = await this.lockAvailable(tx, input.ownerId, input.capsuleId)
      if (capsule.runtimeStatus !== input.expectedStatus && capsule.runtimeStatus !== input.confirmedStatus) {
        throw new IncusError('Confirmed runtime state conflicted with another lifecycle change.', 'CONFLICT', {
          capsuleId: input.capsuleId,
          expectedStatus: input.expectedStatus,
          confirmedStatus: input.confirmedStatus,
          actualStatus: capsule.runtimeStatus,
        })
      }
      const runtimeIp = input.confirmedStatus === 'online' ? input.runtimeIp : null
      const [updated] = await tx
        .update(capsules)
        .set({
          runtimeStatus: input.confirmedStatus,
          runtimeIp,
          runtimeErrorCode: null,
          runtimeErrorMessage: null,
          runtimeErrorDetails: null,
          runtimeErrorAt: null,
          updatedAt: new Date(),
        })
        .where(eq(capsules.id, capsule.id))
        .returning()
      if (input.confirmedStatus === 'offline') {
        await releaseGpus(tx, this.persistence.tables, capsule.id)
      }
      return {
        capsule: toCapsuleState(updated),
        changed: capsule.runtimeStatus !== input.confirmedStatus || capsule.runtimeIp !== runtimeIp,
      }
    })
  }

  public async recordError(input: RuntimeErrorInput): Promise<RuntimeStateResult> {
    const capsules = this.persistence.tables.capsules
    const details = createFailureDetails(input.error, input.context) ?? { context: input.context }
    return await this.persistence.db.transaction(async tx => {
      const capsule = await this.lockAvailable(tx, input.ownerId, input.capsuleId)
      if (capsule.runtimeStatus !== input.expectedStatus && capsule.runtimeStatus !== 'error') {
        throw new IncusError('Runtime uncertainty conflicted with another lifecycle change.', 'CONFLICT', {
          capsuleId: input.capsuleId,
          expectedStatus: input.expectedStatus,
          actualStatus: capsule.runtimeStatus,
        })
      }
      const now = new Date()
      const [updated] = await tx
        .update(capsules)
        .set({
          runtimeStatus: 'error',
          runtimeIp: null,
          runtimeErrorCode: failureCodeFromUnknown(input.error),
          runtimeErrorMessage: failureMessageFromUnknown(input.error, 'Capsule runtime state is uncertain.'),
          runtimeErrorDetails: toJsonObject(details, 'capsule runtime error details'),
          runtimeErrorAt: now,
          updatedAt: now,
        })
        .where(eq(capsules.id, capsule.id))
        .returning()
      return {
        capsule: toCapsuleState(updated),
        changed: capsule.runtimeStatus !== 'error',
      }
    })
  }

  /**
   * Candidate filtering alone is insufficient because an operation can own an
   * already-online capsule while it finishes SSH coordination, so the lock is
   * followed by a fresh operation check.
   */
  private async lockAvailable(tx: CapsuleTransaction<TDatabase>, ownerId: string, capsuleId: string) {
    const operations = this.persistence.tables.capsuleOperations
    const capsule = await lockCapsule<TDatabase>(tx, this.persistence.tables, ownerId, capsuleId)
    if (capsule.lifecycleStatus !== 'active') {
      throw new IncusError('Non-active capsules cannot reconcile runtime state.', 'CONFLICT', {
        capsuleId,
        lifecycleStatus: capsule.lifecycleStatus,
      })
    }
    const [operation] = await tx
      .select({ id: operations.id })
      .from(operations)
      .where(and(eq(operations.capsuleId, capsule.id), inArray(operations.status, NONTERMINAL_OPERATION_STATUSES)))
      .limit(1)
    if (operation) {
      throw new IncusError('Runtime reconciliation cannot write while a capsule operation owns the aggregate.', 'CONFLICT', {
        capsuleId,
        operationId: operation.id,
      })
    }
    return capsule
  }
}
