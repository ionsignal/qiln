import { and, eq, isNull } from 'drizzle-orm'
import {
  CapsuleOperationStatus,
  CapsuleOperationType,
  type CapsulePersistence,
  type CapsuleTables,
  type CapsuleTransaction,
} from '@qiln/core/server'
import { IncusError } from '../../../../../errors'
import { lockOperation, lockResources } from '../../../locks'
import { createCapsuleResourceInventoryDigest } from '../../../resource/inventory'
import { assertOperationLedger, toOperationOutcome } from '../../shared'
import { createResourceInventoryEntries } from '../resource/plan'
import type { CapsuleCreateEvidence } from './evidence'
import type { CapsuleOperationTransitionOutput } from '../../shared'
import type { CapsuleCreateInventoryPolicy } from '../policy/inventory'
import type { CapsuleCreateResourcePlan } from '../resource/types'
import type { CapsuleCreateExecutionInput } from '../types'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'

/**
 * Owns durable execution input, claim, complete inventory and provider intent.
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
    private readonly evidence: CapsuleCreateEvidence<TDatabase, TTables>,
  ) {}

  /**
   * Claim and input validation share one transaction. A successful claim is
   * required before this executor may undertake any operation work.
   */
  public async claim(operationId: string): Promise<{
    input: CapsuleCreateExecutionInput
    operation: CapsuleOperationTransitionOutput
  }> {
    const operations = this.persistence.tables.capsuleOperations
    return await this.persistence.db.transaction(async tx => {
      const { operation, capsule } = await this.lockInput(tx, operationId, CapsuleOperationStatus.ACCEPTED)
      const input = await this.evidence.read(tx, operation, capsule, 'accepted')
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
      return {
        input,
        operation: toOperationOutcome(claimed, capsule).operation,
      }
    })
  }

  /**
   * Commits every planned identity and its digest in one transaction, then
   * returns the validated plan the executor provisions from.
   *
   * Waiting seed consumers must have resolved their exact published source
   * before this boundary. Existing partial evidence is never overwritten.
   */
  public async materialize(operationId: string): Promise<{
    input: CapsuleCreateExecutionInput
    plan: CapsuleCreateResourcePlan
  }> {
    const { capsules, capsuleResources } = this.persistence.tables
    return await this.persistence.db.transaction(async tx => {
      const { operation, capsule } = await this.lockInput(tx, operationId, CapsuleOperationStatus.RUNNING)
      const input = await this.evidence.read(tx, operation, capsule, 'resolved')
      const existing = await lockResources<TDatabase>(tx, this.persistence.tables, capsule.id)
      if (capsule.resourceInventoryDigest !== null || existing.length > 0) {
        throw new IncusError('Capsule create inventory already contains durable evidence.', 'CONFLICT', {
          operationId,
          capsuleId: capsule.id,
          resourceCount: existing.length,
        })
      }
      const plan = this.inventory.plan(input)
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
      this.inventory.assertComplete(input, updated, resources, true)
      return { input, plan }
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
      const input = await this.evidence.read(tx, operation, capsule, 'resolved')
      const resources = await lockResources<TDatabase>(tx, this.persistence.tables, capsule.id)
      this.inventory.assertComplete(input, capsule, resources, true)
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
    assertOperationLedger(
      locked.operation,
      { status: requiredStatus, intent: 'absent' },
      'Capsule create operation is not eligible for this pre-provider execution boundary.',
    )
    if (locked.capsule.lifecycleStatus !== 'provisioning') {
      throw new IncusError('Capsule is not eligible for create execution.', 'CONFLICT', {
        operationId,
        capsuleId: locked.capsule.id,
        lifecycleStatus: locked.capsule.lifecycleStatus,
      })
    }
    return locked
  }
}
