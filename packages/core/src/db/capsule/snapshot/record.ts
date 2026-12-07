import { sql } from 'drizzle-orm'
import { check, index, pgTable, timestamp, uniqueIndex, uuid, type PgColumn } from 'drizzle-orm/pg-core'
import { foreign } from '../foreign'

/**
 * Immutable committed restoration evidence for one capsule state.
 *
 * Create Snapshot inserts this row and every managed-volume provider reference
 * in the same transaction that completes the creating operation. This table is
 * never staging or execution state, and a snapshot is resolved from its
 * operation through `created_by_operation_id`.
 *
 * Reconstruction uses the capsule's write-once Blueprint and rootfs pins, so
 * snapshots carry none. Bind mounts remain unversioned external configuration.
 * A snapshot does not guarantee their contents or availability, mutable rootfs
 * changes, application correctness, Git history, or a detailed explanation of
 * changes.
 *
 * Retirement metadata is mutable availability state, separate from immutable
 * restoration evidence. Retirement must precede destructive provider work and
 * does not itself prove provider deletion.
 */
export function createCapsuleSnapshotsTable(capsuleIdColumn: PgColumn, operationIdColumn: PgColumn) {
  return pgTable(
    'capsule_snapshots',
    {
      id: uuid('id')
        .primaryKey()
        .default(sql`uuidv7()`),
      capsuleId: foreign.required('capsule_id', capsuleIdColumn, 'restrict'),
      createdByOperationId: foreign.required('created_by_operation_id', operationIdColumn, 'restrict'),
      retiredByOperationId: foreign.optional('retired_by_operation_id', operationIdColumn, 'restrict'),
      retiredAt: timestamp('retired_at', {
        withTimezone: true,
        mode: 'date',
        precision: 3,
      }),
      createdAt: timestamp('created_at', {
        withTimezone: true,
        mode: 'date',
        precision: 3,
      })
        .notNull()
        .defaultNow(),
    },
    table => [
      index('capsule_snapshots_capsule_created_idx').on(table.capsuleId, table.createdAt),
      index('capsule_snapshots_retired_by_operation_idx').on(table.retiredByOperationId),
      uniqueIndex('capsule_snapshots_created_by_operation_unique_idx').on(table.createdByOperationId),
      check(
        'capsule_snapshots_retirement_check',
        sql`(
          (${table.retiredAt} IS NULL AND ${table.retiredByOperationId} IS NULL)
          OR (
            ${table.retiredAt} IS NOT NULL
            AND ${table.retiredByOperationId} IS NOT NULL
            AND ${table.retiredAt} >= ${table.createdAt}
          )
        )`,
      ),
    ],
  )
}
