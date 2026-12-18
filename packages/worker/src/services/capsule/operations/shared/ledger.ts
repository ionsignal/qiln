import { inspectOperationLedger, type OperationLedgerExpectation, type OperationLedgerRow } from '@qiln/core/server'
import { IncusError } from '../../../../errors'

/**
 * Proves a locked operation satisfies the nonterminal ledger invariant and the
 * status and provider-intent expectation of the calling boundary.
 */
export function assertOperationLedger(
  operation: OperationLedgerRow & { id: string; type: string },
  expected: OperationLedgerExpectation,
  message: string,
): void {
  const reasons = inspectOperationLedger(operation, expected)
  if (reasons.length > 0) {
    throw new IncusError(message, 'CONFLICT', {
      operationId: operation.id,
      operationType: operation.type,
      operationStatus: operation.status,
      reasons,
    })
  }
}
