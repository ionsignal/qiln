import { and, eq } from 'drizzle-orm'
import {
  CapsuleOperationStatus,
  CapsuleOperationType,
  CapsuleResourceStatus,
  CapsuleResourceType,
  type CapsulePersistence,
  type CapsuleTables,
} from '@qiln/core/server'
import { IncusError } from '../../../../../errors'
import { lockOperation, lockResources } from '../../../locks'
import { toCreateTerminalResult } from './result'
import type { CapsuleCreateInventoryPolicy } from '../policy/inventory'
import type { CapsuleCreateTerminalResult } from '../types'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'

/**
 * Commits successful capsule creation only after locked PostgreSQL evidence
 * proves the exact deterministic resource plan reached its expected terminal
 * accounting states, and any accepted recipe was confirmed installed.
 *
 * This boundary performs no live Incus discovery. Provider state that cannot be
 * proven from the durable ledger must be classified cleanup-required instead.
 */
export class CapsuleCreateCompletion<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(
    private readonly persistence: CapsulePersistence<TDatabase, TTables>,
    private readonly inventory: CapsuleCreateInventoryPolicy,
  ) {}

  public async complete(operationId: string): Promise<CapsuleCreateTerminalResult> {
    const { capsuleOperations, capsules, capsuleRecipeInstalls } = this.persistence.tables
    return await this.persistence.db.transaction(async tx => {
      const { operation, capsule } = await lockOperation<TDatabase>(
        tx,
        this.persistence.tables,
        operationId,
        CapsuleOperationType.CREATE,
      )
      if (
        operation.status !== CapsuleOperationStatus.RUNNING ||
        operation.executionStartedAt === null ||
        operation.providerMutationStartedAt === null ||
        operation.completedAt !== null ||
        operation.failedAt !== null ||
        operation.failureCode !== null ||
        operation.failureMessage !== null ||
        operation.failureDetails !== null
      ) {
        throw new IncusError('Capsule create operation is not eligible for successful completion.', 'CONFLICT', {
          operationId,
          operationStatus: operation.status,
          hasProviderIntent: operation.providerMutationStartedAt !== null,
        })
      }
      if (capsule.lifecycleStatus !== 'provisioning') {
        throw new IncusError('Capsule is not eligible for create completion.', 'CONFLICT', {
          operationId,
          capsuleId: capsule.id,
          lifecycleStatus: capsule.lifecycleStatus,
        })
      }
      const resources = await lockResources<TDatabase>(tx, this.persistence.tables, capsule.id)
      this.inventory.assertComplete(operation.id, capsule, resources)
      for (const resource of resources) {
        const expectedStatus =
          resource.resourceType === CapsuleResourceType.INCUS_PROJECT ||
          resource.resourceType === CapsuleResourceType.BIND_MOUNT
            ? CapsuleResourceStatus.ADOPTED
            : CapsuleResourceStatus.CREATED
        if (
          resource.status !== expectedStatus ||
          resource.failureCode !== null ||
          resource.failureMessage !== null ||
          resource.failureDetails !== null
        ) {
          throw new IncusError('Capsule create resource has not reached its required terminal outcome.', 'CONFLICT', {
            operationId,
            resourceId: resource.id,
            resourceKey: resource.resourceKey,
            expectedStatus,
            actualStatus: resource.status,
          })
        }
      }
      const [install] = await tx
        .select({ installedAt: capsuleRecipeInstalls.installedAt })
        .from(capsuleRecipeInstalls)
        .where(eq(capsuleRecipeInstalls.operationId, operation.id))
        .limit(1)
      if (install && install.installedAt === null) {
        throw new IncusError('Capsule create recipe installation has not been confirmed.', 'CONFLICT', {
          operationId,
        })
      }
      const now = new Date()
      const [completedOperation] = await tx
        .update(capsuleOperations)
        .set({
          status: CapsuleOperationStatus.COMPLETED,
          completedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(capsuleOperations.id, operation.id),
            eq(capsuleOperations.type, CapsuleOperationType.CREATE),
            eq(capsuleOperations.status, CapsuleOperationStatus.RUNNING),
          ),
        )
        .returning()
      const [activeCapsule] = await tx
        .update(capsules)
        .set({
          lifecycleStatus: 'active',
          runtimeStatus: 'offline',
          runtimeIp: null,
          updatedAt: now,
        })
        .where(
          and(
            eq(capsules.id, capsule.id),
            eq(capsules.ownerId, operation.ownerId),
            eq(capsules.lifecycleStatus, 'provisioning'),
          ),
        )
        .returning()
      if (!completedOperation || !activeCapsule) {
        throw new IncusError('Failed to atomically finalize capsule creation.', 'CONFLICT', {
          operationId,
        })
      }
      return toCreateTerminalResult(completedOperation, activeCapsule)
    })
  }
}
