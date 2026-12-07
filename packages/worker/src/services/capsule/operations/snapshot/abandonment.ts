import { CapsuleOperationType } from '@qiln/core/server'
import { IncusError } from '../../../../errors'
import {
  assertAbandonedOperationTransitionIdentity,
  assertAbandonedOperationTransitionTerminal,
  assertAbandonedOperationType,
  type CapsuleOperationAbandonmentClassificationResult,
  type CapsuleOperationAbandonmentHandler,
} from '../abandonment'
import type { CapsuleOperationEventPublisher, CapsuleStateEventPublisher } from '../../events'
import type { PersistedCapsuleOperation } from '../shared/types'
import type { SnapshotRepository } from './persistence'

export interface SnapshotAbandonmentDependencies {
  repository: SnapshotRepository
  operationEvents: CapsuleOperationEventPublisher
  stateEvents: CapsuleStateEventPublisher
}

/**
 * Classifies abandoned snapshot operations using PostgreSQL evidence only.
 *
 * Even apparently compensated resources do not authorize startup execution,
 * deletion, or continuation of a previous process's work.
 */
export class SnapshotAbandonment implements CapsuleOperationAbandonmentHandler {
  public readonly operationType = CapsuleOperationType.SNAPSHOT_CREATE

  constructor(private readonly dependencies: SnapshotAbandonmentDependencies) {}

  public async classify(
    operation: PersistedCapsuleOperation,
  ): Promise<CapsuleOperationAbandonmentClassificationResult> {
    assertAbandonedOperationType(operation, this.operationType)
    const result = await this.dependencies.repository.fail({
      operationId: operation.id,
      error: new IncusError('Create Snapshot was abandoned by a previous Worker process.', 'API_ERROR', {
        operationId: operation.id,
        policy: 'never_resume_abandoned_snapshot_operations',
      }),
      origin: 'abandoned',
    })
    if (!result) {
      return {
        classified: false,
      }
    }
    assertAbandonedOperationTransitionIdentity(operation, result.operation)
    assertAbandonedOperationTransitionTerminal(result.operation)
    if (result.capsule.capsuleId !== operation.capsuleId) {
      throw new IncusError('Snapshot abandonment returned another capsule identity.', 'CONFLICT')
    }
    this.dependencies.operationEvents.publishChanged(result.operation)
    this.dependencies.stateEvents.publishChanged(result.operation.ownerId, result.capsule)
    return {
      classified: true,
      operation: result.operation,
    }
  }
}
