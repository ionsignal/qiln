import { CapsuleOperationStatus, type CapsuleOperationTypeValue } from '@qiln/core/server'
import type { CapsuleOperationOutcome, PersistedCapsuleOperation } from '../shared'

/**
 * Operation-specific startup abandonment policy.
 *
 * Implementations own the classification transaction and must never invoke an
 * executor, retry provider work, resume a step, or infer classification from
 * process-local state. A null result means the operation is no longer
 * nonterminal.
 */
export interface AbandonedOperationClassifier {
  classifyAbandoned(operationId: string): Promise<CapsuleOperationOutcome | null>
}

/**
 * Keyed by every durable operation type, so introducing a type without an
 * abandonment policy fails type checking instead of startup.
 */
export type AbandonedOperationClassifiers = Readonly<Record<CapsuleOperationTypeValue, AbandonedOperationClassifier>>

/**
 * Verifies a committed classification before any invalidation is published,
 * so a wiring defect never publishes state for another operation or capsule.
 */
export function assertAbandonedClassification(
  discovered: PersistedCapsuleOperation,
  { operation, capsule }: CapsuleOperationOutcome,
): void {
  const mismatches = [
    operation.operationId !== discovered.id && 'operationId',
    operation.ownerId !== discovered.ownerId && 'ownerId',
    operation.capsuleId !== discovered.capsuleId && 'capsuleId',
    operation.operationType !== discovered.type && 'operationType',
    capsule.capsuleId !== discovered.capsuleId && 'capsuleState',
  ].filter((field): field is string => field !== false)
  if (mismatches.length > 0) {
    throw new Error(
      `[CapsuleOperationAbandonment] Classification of '${discovered.type}' operation '${discovered.id}' committed the wrong durable identity. Mismatched fields: ${mismatches.join(', ')}.`,
    )
  }
  if (
    operation.operationStatus === CapsuleOperationStatus.ACCEPTED ||
    operation.operationStatus === CapsuleOperationStatus.RUNNING
  ) {
    throw new Error(
      `[CapsuleOperationAbandonment] Classification of operation '${discovered.id}' returned nonterminal status '${operation.operationStatus}'.`,
    )
  }
}
