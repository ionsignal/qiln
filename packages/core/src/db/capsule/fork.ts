import { index, pgTable, timestamp, type PgColumn } from 'drizzle-orm/pg-core'
import { foreign } from './foreign'

/**
 * Fork lineage: the committed snapshot a capsule was created from.
 *
 * Fork inherits its Blueprint and rootfs pins and clones its versioned volumes
 * from the snapshot's provider references. The restrict reference on the origin
 * snapshot, together with the destroy guard, keeps a source capsule's snapshots
 * from being retired while a live fork depends on them.
 */
export function createCapsuleForksTable(capsuleIdColumn: PgColumn, originSnapshotIdColumn: PgColumn) {
  return pgTable(
    'capsule_forks',
    {
      capsuleId: foreign.primary('capsule_id', capsuleIdColumn, 'cascade'),
      originSnapshotId: foreign.required('origin_snapshot_id', originSnapshotIdColumn, 'restrict'),
      createdAt: timestamp('created_at', {
        withTimezone: true,
        mode: 'date',
        precision: 3,
      })
        .notNull()
        .defaultNow(),
    },
    table => [index('capsule_forks_origin_snapshot_idx').on(table.originSnapshotId)],
  )
}
