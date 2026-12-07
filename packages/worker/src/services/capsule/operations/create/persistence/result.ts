import { CapsuleCreateReceiptSchema, CapsuleOperationType, type CapsuleTables } from '@qiln/core/server'
import { toCapsuleOperationTransition, toCapsuleState } from '../../shared'
import type { CapsuleOperationTransitionOutput, CapsuleStateSource } from '../../shared'
import type { CapsuleCreateAcceptanceResult, CapsuleCreateTerminalResult } from '../types'

type OperationResultRow = Pick<
  CapsuleTables['capsuleOperations']['$inferSelect'],
  'id' | 'ownerId' | 'capsuleId' | 'status'
>

/**
 * Maps already-validated durable create rows without deciding eligibility,
 * opening transactions, or reconstructing state from executor assumptions.
 */
export function toCreateOperationTransition(operation: OperationResultRow): CapsuleOperationTransitionOutput {
  return toCapsuleOperationTransition({
    ownerId: operation.ownerId,
    operationId: operation.id,
    capsuleId: operation.capsuleId,
    operationType: CapsuleOperationType.CREATE,
    operationStatus: operation.status,
  })
}

export function toCreateTerminalResult(
  operation: OperationResultRow,
  capsule: CapsuleStateSource,
): CapsuleCreateTerminalResult {
  return {
    operation: toCreateOperationTransition(operation),
    capsule: toCapsuleState(capsule),
  }
}

export function toCreateAcceptanceResult(
  operation: OperationResultRow,
  capsule: CapsuleStateSource,
  newlyAccepted: boolean,
): CapsuleCreateAcceptanceResult {
  return {
    ...toCreateTerminalResult(operation, capsule),
    newlyAccepted,
    receipt: CapsuleCreateReceiptSchema.parse({
      operationId: operation.id,
      operationType: CapsuleOperationType.CREATE,
      operationStatus: operation.status,
      capsuleId: operation.capsuleId,
      name: capsule.name,
      replayed: !newlyAccepted,
    }),
  }
}
