import { CapsuleCreateReceiptSchema, CapsuleOperationType } from '@qiln/core/server'
import { toOperationOutcome, type CapsuleOperationOutcomeSource, type CapsuleStateSource } from '../../shared'
import type { CapsuleCreateAcceptanceResult } from '../types'

/**
 * Maps already-validated durable create rows without deciding eligibility,
 * opening transactions, or reconstructing state from executor assumptions.
 */
export function toCreateAcceptanceResult(
  operation: CapsuleOperationOutcomeSource,
  capsule: CapsuleStateSource,
  newlyAccepted: boolean,
): CapsuleCreateAcceptanceResult {
  return {
    ...toOperationOutcome(operation, capsule),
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
