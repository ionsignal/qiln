import { GlobalError, GlobalErrorCode } from '../errors'
import {
  CapsuleOperationStatus,
  CapsuleOperationSummarySchema,
  type CapsuleOperationFailure,
  type CapsuleOperationSummary,
} from '../schemas/capsule/operations'
import type { CapsuleTables } from '../db/capsule/schema'

const SAFE_FAILURE_CODE = /^[A-Z][A-Z0-9_:-]{0,127}$/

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
  | 'failureMessage'
>

function integrityError(message: string, operationId: string): GlobalError {
  return new GlobalError(message, GlobalErrorCode.INTERNAL_ERROR, { operationId })
}

export function toIsoTimestamp(value: Date, field: string): string {
  if (Number.isNaN(value.getTime())) {
    throw new GlobalError(`Durable state contains an invalid '${field}' timestamp.`, GlobalErrorCode.INTERNAL_ERROR)
  }
  return value.toISOString()
}

export function toNullableIsoTimestamp(value: Date | null, field: string): string | null {
  return value === null ? null : toIsoTimestamp(value, field)
}

/**
 * Raw provider messages are never exposed because they may contain provider
 * diagnostics, host details, or paths. The persisted code survives only when it
 * fits the narrow client-safe vocabulary.
 */
function toFailure(operation: CapsuleOperationRow): CapsuleOperationFailure | null {
  const { failedAt, failureCode, failureMessage } = operation
  if (failedAt === null && failureCode === null && failureMessage === null) {
    return null
  }
  if (failedAt === null || failureCode === null || failureMessage === null) {
    throw integrityError('Durable capsule operation contains incomplete failure state.', operation.id)
  }
  const cleanup = operation.status === CapsuleOperationStatus.CLEANUP_REQUIRED
  const code = failureCode.trim()
  return {
    code: SAFE_FAILURE_CODE.test(code)
      ? code
      : cleanup
        ? 'CAPSULE_OPERATION_CLEANUP_REQUIRED'
        : 'CAPSULE_OPERATION_FAILED',
    message: cleanup
      ? 'This capsule operation requires manual cleanup and inspection.'
      : 'The capsule operation failed.',
    occurredAt: toIsoTimestamp(failedAt, 'failedAt'),
  }
}

function assertConsistent(operation: CapsuleOperationRow): void {
  const nonterminal =
    operation.status === CapsuleOperationStatus.ACCEPTED || operation.status === CapsuleOperationStatus.RUNNING
  if (!nonterminal) {
    return
  }
  const contradictory =
    operation.completedAt !== null ||
    operation.failedAt !== null ||
    operation.failureCode !== null ||
    operation.failureMessage !== null ||
    (operation.status === CapsuleOperationStatus.ACCEPTED &&
      (operation.executionStartedAt !== null || operation.providerMutationStartedAt !== null)) ||
    (operation.status === CapsuleOperationStatus.RUNNING && operation.executionStartedAt === null)
  if (contradictory) {
    throw integrityError('Nonterminal capsule operation contains contradictory execution evidence.', operation.id)
  }
}

/**
 * Projects durable operation evidence into the client-safe summary. Callers own
 * authorization and the consistency of the surrounding read.
 */
export function toOperationSummary(operation: CapsuleOperationRow): CapsuleOperationSummary {
  assertConsistent(operation)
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
    failure: toFailure(operation),
  })
}
