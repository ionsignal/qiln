import { jsonb, pgTable, text, uniqueIndex, type PgColumn } from 'drizzle-orm/pg-core'
import { foreign } from '../foreign'
import type {
  CapsuleBlueprintDigest,
  CapsuleBlueprintPin,
  CapsuleBranchName,
  CapsuleRootfsImagePin,
} from '../../../schemas'

/**
 * Immutable operation-specific input and committed-result references for one
 * capsule create operation.
 *
 * The base `capsule_operations` row owns common mutation-control state such as
 * actor provenance, idempotency, execution fences, and terminal status. This
 * extension owns only create-specific immutable input and the root branch
 * produced by that mutation.
 *
 * `rootfsImagePin` records the exact image selected from the mutable Blueprint
 * alias before provider mutation. Create Snapshot and restoration paths use
 * this pin rather than resolving the alias again.
 *
 * The referenced root branch remains the domain object. This row describes the
 * create mutation and must not become an alternate source of mutable branch
 * lifecycle or runtime state.
 *
 * PostgreSQL foreign keys prove row identity but cannot enforce that the
 * referenced base operation has type `create`. Create repositories must verify
 * the operation discriminator whenever this extension authorizes execution,
 * replay, terminalization, or abandonment classification.
 */
export function createCapsuleCreateOperationsTable(operationIdColumn: PgColumn, rootBranchIdColumn: PgColumn) {
  return pgTable(
    'capsule_create_operations',
    {
      operationId: foreign.primary('operation_id', operationIdColumn, 'cascade'),
      rootBranchId: foreign.required('root_branch_id', rootBranchIdColumn),
      rootBranchName: text('root_branch_name').$type<CapsuleBranchName>().notNull(),
      blueprintName: text('blueprint_name').notNull(),
      blueprintDigest: text('blueprint_digest').$type<CapsuleBlueprintDigest>().notNull(),
      blueprintPin: jsonb('blueprint_pin').$type<CapsuleBlueprintPin>().notNull(),
      rootfsImagePin: jsonb('rootfs_image_pin').$type<CapsuleRootfsImagePin>().notNull(),
      cpu: text('cpu').notNull(),
      memory: text('memory').notNull(),
    },
    table => [uniqueIndex('capsule_create_operations_root_branch_unique_idx').on(table.rootBranchId)],
  )
}
