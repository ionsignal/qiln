import { GlobalError, GlobalErrorCode } from '../errors'
import { inspectOperationLedger } from '../ledger'
import {
  CapsuleOperationSummarySchema,
  isNonterminalOperationStatus,
  type CapsuleOperationSummary,
} from '../schemas/capsule/operations'
import { toIsoTimestamp, toNullableIsoTimestamp } from '../utils/time'
import { toCapsuleFailure } from './failure'
import type { CapsuleTables } from '../db/capsule/schema'

export type CapsuleOperationRow = Pick<
  CapsuleTables['capsuleOperations']['$inferSelect'],
  | 'id'
  | 'capsuleId'
  | 'actorType'
  | 'actorId'
  | 'type'
  | 'status'
  | 'acceptedAt'
  | 'executionStartedAt'
  | 'providerMutationStartedAt'
  | 'completedAt'
  | 'failedAt'
  | 'failureCode'
>

/**
 * Projects durable operation evidence into the client-safe summary. Callers own
 * authorization and the consistency of the surrounding read.
 *
 * The persisted failure code is already a public catalog code. Technical codes
 * and provider diagnostics remain in server-only failure details.
 */
export function toOperationSummary(operation: CapsuleOperationRow): CapsuleOperationSummary {
  if (isNonterminalOperationStatus(operation.status) && inspectOperationLedger(operation).length > 0) {
    throw new GlobalError(
      'Nonterminal capsule operation contains contradictory execution evidence.',
      GlobalErrorCode.INTERNAL_ERROR,
      { operationId: operation.id },
    )
  }
  return CapsuleOperationSummarySchema.parse({
    id: operation.id,
    capsuleId: operation.capsuleId,
    actor: {
      type: operation.actorType,
      id: operation.actorId,
    },
    type: operation.type,
    status: operation.status,
    acceptedAt: toIsoTimestamp(operation.acceptedAt, 'acceptedAt'),
    executionStartedAt: toNullableIsoTimestamp(operation.executionStartedAt, 'executionStartedAt'),
    providerMutationStartedAt: toNullableIsoTimestamp(operation.providerMutationStartedAt, 'providerMutationStartedAt'),
    completedAt: toNullableIsoTimestamp(operation.completedAt, 'completedAt'),
    failedAt: toNullableIsoTimestamp(operation.failedAt, 'failedAt'),
    failure: toCapsuleFailure(operation.failureCode, operation.failedAt),
  })
}
