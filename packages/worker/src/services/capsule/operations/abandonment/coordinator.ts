import { assertAbandonedClassification, type AbandonedOperationClassifiers } from './handler'
import type { CapsuleOperationEventPublisher, CapsuleStateEventPublisher } from '../../events'
import type {
  CapsuleOperationReader,
  CapsuleOperationStepStore,
  CapsuleOperationTransitionOutput,
  PersistedCapsuleOperation,
} from '../shared'

const LOGGER_PREFIX = '[CapsuleOperationAbandonmentCoordinator]'
const ABANDONED_STEP_FAILURE_CODE = 'ABANDONED_CAPSULE_OPERATION'
const ABANDONED_STEP_FAILURE_MESSAGE = 'Capsule operation was abandoned before completion.'

export interface CapsuleOperationAbandonmentCoordinatorDependencies {
  reader: CapsuleOperationReader
  steps: CapsuleOperationStepStore
  classifiers: AbandonedOperationClassifiers
  operationEvents: CapsuleOperationEventPublisher
  stateEvents: CapsuleStateEventPublisher
}

/**
 * Coordinates startup classification of durable nonterminal capsule operations.
 *
 * Operation-specific repositories own classification transactions and failure
 * policy. This coordinator owns dispatch, committed-result validation,
 * invalidation publication, and post-classification step accounting.
 *
 * Classification remains fail-closed:
 *
 * - Operations are classified sequentially;
 * - A classification failure aborts Worker startup;
 * - Executors are never invoked;
 * - Provider mutations are never retried;
 * - Operation steps are never treated as resumable checkpoints.
 */
export class CapsuleOperationAbandonmentCoordinator {
  constructor(private readonly dependencies: CapsuleOperationAbandonmentCoordinatorDependencies) {}

  public async classifyAtStartup(): Promise<void> {
    const { reader, classifiers, operationEvents, stateEvents } = this.dependencies
    const operations = await reader.listNonterminal()
    if (operations.length === 0) {
      return
    }
    console.warn(
      `${LOGGER_PREFIX} Found ${operations.length} nonterminal capsule operation(s) from an earlier Worker process. Classifying without resuming execution.`,
    )
    let classifiedCount = 0
    for (const operation of operations) {
      try {
        const result = await classifiers[operation.type].classifyAbandoned(operation.id)
        if (!result) {
          continue
        }
        assertAbandonedClassification(operation, result)
        classifiedCount++
        operationEvents.publishChanged(result.operation)
        stateEvents.publishChanged(result.operation.ownerId, result.capsule)
        await this.markAbandonedStepsFailedBestEffort(operation, result.operation)
      } catch (error: unknown) {
        console.error(
          `${LOGGER_PREFIX} Failed to classify abandoned '${operation.type}' operation '${operation.id}'. Worker startup must fail closed.`,
          error,
        )
        throw error
      }
    }
    console.warn(
      `${LOGGER_PREFIX} Startup abandonment classification finished. Classified ${classifiedCount}; no longer nonterminal ${operations.length - classifiedCount}.`,
    )
  }

  /**
   * Step accounting is inspection data. Failure to update it must not alter,
   * retry, or obscure the committed operation-specific classification.
   */
  private async markAbandonedStepsFailedBestEffort(
    discoveredOperation: PersistedCapsuleOperation,
    committedOperation: CapsuleOperationTransitionOutput,
  ): Promise<void> {
    try {
      await this.dependencies.steps.markNonterminalStepsFailedAfterAbandonedClassification({
        operationId: committedOperation.operationId,
        failureCode: ABANDONED_STEP_FAILURE_CODE,
        failureMessage: ABANDONED_STEP_FAILURE_MESSAGE,
        context: {
          operationId: committedOperation.operationId,
          operationType: committedOperation.operationType,
          capsuleId: committedOperation.capsuleId,
          previousOperationStatus: discoveredOperation.status,
          classifiedOperationStatus: committedOperation.operationStatus,
          providerIntentCommitted: discoveredOperation.providerMutationStartedAt !== null,
          providerMutationStartedAt: discoveredOperation.providerMutationStartedAt?.toISOString() ?? null,
          classification: 'startup_abandoned_operation_classification',
          policy: 'no_executor_replay_after_worker_restart',
        },
      })
    } catch (error: unknown) {
      console.error(
        `${LOGGER_PREFIX} Operation '${committedOperation.operationId}' was classified as '${committedOperation.operationStatus}', but its remaining nonterminal step records could not be marked failed.`,
        error,
      )
    }
  }
}
