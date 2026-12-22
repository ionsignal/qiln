import {
  CapsuleOperationEventName,
  TargetType,
  type CapsuleChannel,
  type CapsuleEventInput,
} from '@qiln/core/server'
import type { CapsuleOperationStepTransition, CapsuleOperationTransitionOutput } from '../operations/shared/types'

/**
 * Publishes best-effort invalidation hints for committed capsule operation and
 * operation-step transitions.
 *
 * Inputs must come from committed repository output or a fresh durable read
 * after commit. The publisher deliberately accepts no operation-specific
 * domain references, provider data, failure diagnostics, request context, or
 * original command payload.
 *
 * Consumers must refetch PostgreSQL-authoritative operation state after
 * receiving an event. Event delivery and ordering are not guaranteed.
 */
export class CapsuleOperationEventPublisher {
  constructor(private readonly channel: CapsuleChannel) {}

  public publishChanged(operation: CapsuleOperationTransitionOutput): void {
    this.send(
      CapsuleOperationEventName.OPERATION_CHANGED,
      {
        type: CapsuleOperationEventName.OPERATION_CHANGED,
        target: {
          type: TargetType.OWNER,
          id: operation.ownerId,
        },
        operationId: operation.operationId,
        operationType: operation.operationType,
        operationStatus: operation.operationStatus,
        capsuleId: operation.capsuleId,
      },
      `committed operation '${operation.operationId}' status '${operation.operationStatus}'`,
    )
  }

  public publishStepChanged(step: CapsuleOperationStepTransition): void {
    this.send(
      CapsuleOperationEventName.OPERATION_STEP_CHANGED,
      {
        type: CapsuleOperationEventName.OPERATION_STEP_CHANGED,
        target: {
          type: TargetType.OWNER,
          id: step.ownerId,
        },
        capsuleId: step.capsuleId,
        operationId: step.operationId,
        stepKey: step.stepKey,
        stepStatus: step.stepStatus,
      },
      `committed step '${step.stepKey}' of operation '${step.operationId}' status '${step.stepStatus}'`,
    )
  }

  private send<TName extends CapsuleOperationEventName>(
    name: TName,
    event: CapsuleEventInput<TName>,
    description: string,
  ): void {
    void this.channel.publish(name, event).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : 'Unknown operation event publishing error'
      console.warn(`[CapsuleOperationEventPublisher] Failed to publish ${description}:`, message)
    })
  }
}
