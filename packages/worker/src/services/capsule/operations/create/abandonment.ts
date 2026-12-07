import { CapsuleOperationType, type CapsuleTables } from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import {
  assertAbandonedOperationTransitionIdentity,
  assertAbandonedOperationTransitionTerminal,
  assertAbandonedOperationType,
  type CapsuleOperationAbandonmentClassificationResult,
  type CapsuleOperationAbandonmentHandler,
} from '../abandonment'
import type { CapsuleOperationEventPublisher, CapsuleStateEventPublisher } from '../../events'
import type { PersistedCapsuleOperation } from '../shared'
import type { CapsuleCreateRepository } from './persistence/repository'

export interface CapsuleCreateAbandonmentHandlerDependencies<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  repository: CapsuleCreateRepository<TDatabase, TTables>
  operationEvents: CapsuleOperationEventPublisher
  stateEvents: CapsuleStateEventPublisher
}

/**
 * Applies create-specific startup abandonment policy through the repository
 * facade.
 *
 * The classification capability owns the transaction and decides whether the
 * durable operation, capsule, and provider fence prove a safe pre-provider
 * failure or require manual cleanup. This adapter publishes invalidations only
 * from the committed classification result.
 */
export class CapsuleCreateAbandonmentHandler<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> implements CapsuleOperationAbandonmentHandler {
  public readonly operationType = CapsuleOperationType.CREATE

  constructor(private readonly dependencies: CapsuleCreateAbandonmentHandlerDependencies<TDatabase, TTables>) {}

  public async classify(
    operation: PersistedCapsuleOperation,
  ): Promise<CapsuleOperationAbandonmentClassificationResult> {
    assertAbandonedOperationType(operation, this.operationType)

    const result = await this.dependencies.repository.classifyAbandoned(operation.id)
    if (!result) {
      return {
        classified: false,
      }
    }

    assertAbandonedOperationTransitionIdentity(operation, result.operation)
    assertAbandonedOperationTransitionTerminal(result.operation)
    if (result.capsule.capsuleId !== result.operation.capsuleId) {
      throw new Error(
        `[CapsuleCreateAbandonmentHandler] State result belongs to capsule '${result.capsule.capsuleId}', but operation '${result.operation.operationId}' belongs to capsule '${result.operation.capsuleId}'.`,
      )
    }

    this.dependencies.operationEvents.publishChanged(result.operation)
    this.dependencies.stateEvents.publishChanged(result.operation.ownerId, result.capsule)
    return {
      classified: true,
      operation: result.operation,
    }
  }
}
