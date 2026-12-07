import {
  assertAbandonedOperationTransitionIdentity,
  assertAbandonedOperationTransitionTerminal,
  assertAbandonedOperationType,
  type CapsuleOperationAbandonmentClassificationResult,
  type CapsuleOperationAbandonmentHandler,
} from '../abandonment'
import type { CapsuleOperationEventPublisher, CapsuleStateEventPublisher } from '../../events'
import type { PersistedCapsuleOperation } from '../shared'
import type { RuntimeRepository } from './persistence'
import type { RuntimeOperationType } from './types'

export interface RuntimeAbandonmentDependencies<TOperation extends RuntimeOperationType> {
  repository: Pick<RuntimeRepository<TOperation>, 'type' | 'classifyAbandoned'>
  operationEvents: CapsuleOperationEventPublisher
  stateEvents: CapsuleStateEventPublisher
}

/**
 * Binds shared abandonment publication to one concrete operation discriminator.
 *
 * Classification never executes provider work. Invalidations are emitted only
 * after the repository commits and the returned identities are verified.
 */
export class RuntimeAbandonment<TOperation extends RuntimeOperationType>
  implements CapsuleOperationAbandonmentHandler
{
  public readonly operationType: TOperation

  constructor(private readonly dependencies: RuntimeAbandonmentDependencies<TOperation>) {
    this.operationType = dependencies.repository.type
  }

  public async classify(
    operation: PersistedCapsuleOperation,
  ): Promise<CapsuleOperationAbandonmentClassificationResult> {
    assertAbandonedOperationType(operation, this.operationType)

    const result = await this.dependencies.repository.classifyAbandoned(operation.id)
    if (result === null) {
      return {
        classified: false,
      }
    }

    assertAbandonedOperationTransitionIdentity(operation, result.operation)
    assertAbandonedOperationTransitionTerminal(result.operation)

    if (result.capsule.capsuleId !== result.operation.capsuleId) {
      throw new Error(
        `Runtime abandonment returned capsule '${result.capsule.capsuleId}' for operation '${operation.id}' of capsule '${result.operation.capsuleId}'.`,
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
