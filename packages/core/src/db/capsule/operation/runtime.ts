import { index, pgTable, text, type PgColumn } from 'drizzle-orm/pg-core'
import { foreign } from '../foreign'
import type { CapsuleBranchName } from '../../../schemas/capsule/branch'

/**
 * Immutable target identity for one branch start or stop operation.
 *
 * The base operation owns actor provenance, idempotency, execution state, and
 * provider intent. This extension records the exact branch UUID and its
 * acceptance-time name without duplicating mutable branch runtime state.
 *
 * Multiple operations may reference the same branch. Branch deletion remains
 * restricted while operation history references it.
 *
 * Foreign keys prove row identity, not operation type or ownership agreement.
 * Repositories must verify that the base operation is the expected branch_start
 * or branch_stop operation and that its owner and capsule match the branch.
 */
export function createCapsuleBranchRuntimeOperationsTable(operationIdColumn: PgColumn, branchIdColumn: PgColumn) {
  return pgTable(
    'capsule_branch_runtime_operations',
    {
      operationId: foreign.primary('operation_id', operationIdColumn, 'cascade'),
      branchId: foreign.required('branch_id', branchIdColumn, 'restrict'),
      branchName: text('branch_name').$type<CapsuleBranchName>().notNull(),
    },
    table => [index('capsule_branch_runtime_operations_branch_idx').on(table.branchId)],
  )
}
