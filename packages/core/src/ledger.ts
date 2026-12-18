import {
  CapsuleOperationStatus,
  isNonterminalOperationStatus,
  type CapsuleOperationStatusValue,
} from './schemas/capsule/operations'

export interface OperationLedgerRow {
  status: CapsuleOperationStatusValue
  executionStartedAt: Date | null
  providerMutationStartedAt: Date | null
  completedAt: Date | null
  failedAt: Date | null
  failureCode: string | null
  failureMessage: string | null
  failureDetails?: unknown
}

/**
 * Status and provider intent a caller requires beyond basic consistency.
 * Omitting a field leaves it unconstrained.
 */
export interface OperationLedgerExpectation {
  status?: typeof CapsuleOperationStatus.ACCEPTED | typeof CapsuleOperationStatus.RUNNING
  intent?: 'absent' | 'recorded'
}

/**
 * Inspects the durable ledger invariant of a nonterminal operation: no terminal
 * evidence, `accepted` carries no execution timestamps, `running` carries an
 * execution timestamp, and provider intent implies running execution.
 *
 * Returns the contradictions found. An empty list means the ledger is
 * consistent with the expectation.
 */
export function inspectOperationLedger(
  operation: OperationLedgerRow,
  expected: OperationLedgerExpectation = {},
): string[] {
  if (!isNonterminalOperationStatus(operation.status)) {
    return ['operation_not_nonterminal']
  }
  const reasons: string[] = []
  const accepted = operation.status === CapsuleOperationStatus.ACCEPTED
  const intentRecorded = operation.providerMutationStartedAt !== null
  const terminalEvidence = [
    operation.completedAt,
    operation.failedAt,
    operation.failureCode,
    operation.failureMessage,
    operation.failureDetails,
  ].some(value => value !== null && value !== undefined)
  if (terminalEvidence) {
    reasons.push('nonterminal_operation_contains_terminal_evidence')
  }
  if (accepted && operation.executionStartedAt !== null) {
    reasons.push('accepted_operation_contains_execution_timestamp')
  }
  if (!accepted && operation.executionStartedAt === null) {
    reasons.push('running_operation_missing_execution_timestamp')
  }
  if (intentRecorded && (accepted || operation.executionStartedAt === null)) {
    reasons.push('provider_intent_without_running_execution')
  }
  if (expected.status !== undefined && operation.status !== expected.status) {
    reasons.push('unexpected_operation_status')
  }
  if (expected.intent !== undefined && intentRecorded !== (expected.intent === 'recorded')) {
    reasons.push('unexpected_provider_intent')
  }
  return reasons
}
