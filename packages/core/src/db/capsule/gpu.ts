import { sql } from 'drizzle-orm'
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid, type PgColumn } from 'drizzle-orm/pg-core'
import { foreign } from './foreign'

/**
 * Host GPU assignment ledger.
 *
 * A row holds one physical card for one capsule from start acceptance until a
 * proven-offline outcome releases it. Cleanup-required outcomes keep their rows,
 * so an uncertain runtime never frees a card that another capsule could claim.
 * The partial unique index makes exclusivity a database guarantee instead of an
 * application check.
 */
export function createCapsuleGpuAssignmentsTable(capsuleIdColumn: PgColumn, operationIdColumn: PgColumn) {
  return pgTable(
    'capsule_gpu_assignments',
    {
      id: uuid('id')
        .primaryKey()
        .default(sql`uuidv7()`),
      capsuleId: foreign.required('capsule_id', capsuleIdColumn, 'cascade'),
      operationId: foreign.required('operation_id', operationIdColumn, 'cascade'),
      pciAddress: text('pci_address').notNull(),
      assignedAt: timestamp('assigned_at', {
        withTimezone: true,
        mode: 'date',
        precision: 3,
      })
        .notNull()
        .defaultNow(),
      releasedAt: timestamp('released_at', {
        withTimezone: true,
        mode: 'date',
        precision: 3,
      }),
    },
    table => [
      index('capsule_gpu_assignments_capsule_idx').on(table.capsuleId),
      uniqueIndex('capsule_gpu_assignments_active_pci_unique_idx')
        .on(table.pciAddress)
        .where(sql`${table.releasedAt} IS NULL`),
      check(
        'capsule_gpu_assignments_pci_check',
        sql`${table.pciAddress} ~ '^[0-9a-f]{4}:[0-9a-f]{2}:[0-9a-f]{2}\\.[0-7]$'`,
      ),
    ],
  )
}
