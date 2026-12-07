import { sql } from 'drizzle-orm'
import {
  check,
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type PgColumn,
} from 'drizzle-orm/pg-core'
import { foreign } from '../foreign'
import { capsuleSnapshotResourceKindEnum, capsuleSnapshotResourceProviderEnum } from '../snapshot/resource'
import { CapsuleSnapshotCreateResourceStatusValues, type CapsuleBlueprintIdentifier } from '../../../schemas'

export const capsuleSnapshotCreateResourceStatusEnum = pgEnum(
  'capsule_snapshot_create_resource_status',
  CapsuleSnapshotCreateResourceStatusValues,
)

/**
 * Per-volume provider-mutation accounting for one Create Snapshot operation.
 *
 * Rows are planned at acceptance from the capsule's resource inventory and
 * record execution outcomes only. A successful row becomes restoration
 * authority solely when the atomic commit transaction copies it into a
 * committed snapshot reference.
 */
export function createCapsuleSnapshotCreateResourcesTable(
  operationIdColumn: PgColumn,
  sourceResourceIdColumn: PgColumn,
) {
  return pgTable(
    'capsule_snapshot_create_resources',
    {
      id: uuid('id')
        .primaryKey()
        .default(sql`uuidv7()`),
      operationId: foreign.required('operation_id', operationIdColumn, 'restrict'),
      sourceResourceId: foreign.required('source_resource_id', sourceResourceIdColumn, 'restrict'),
      provider: capsuleSnapshotResourceProviderEnum('provider').notNull(),
      kind: capsuleSnapshotResourceKindEnum('kind').notNull(),
      blueprintVolumeName: text('blueprint_volume_name').$type<CapsuleBlueprintIdentifier>().notNull(),
      project: text('project').notNull(),
      pool: text('pool').notNull(),
      sourceVolume: text('source_volume').notNull(),
      snapshotName: text('snapshot_name').notNull(),
      status: capsuleSnapshotCreateResourceStatusEnum('status').notNull().default('planned'),
      failureCode: text('failure_code'),
      failureMessage: text('failure_message'),
      failureDetails: jsonb('failure_details').$type<Record<string, unknown>>(),
      createdAt: timestamp('created_at', {
        withTimezone: true,
        mode: 'date',
        precision: 3,
      })
        .notNull()
        .defaultNow(),
      updatedAt: timestamp('updated_at', {
        withTimezone: true,
        mode: 'date',
        precision: 3,
      })
        .notNull()
        .defaultNow(),
    },
    table => [
      index('capsule_snap_create_resources_operation_idx').on(table.operationId),
      index('capsule_snap_create_resources_source_resource_idx').on(table.sourceResourceId),
      index('capsule_snap_create_resources_status_idx').on(table.status),
      uniqueIndex('capsule_snap_create_resources_operation_source_unique_idx').on(
        table.operationId,
        table.sourceResourceId,
      ),
      uniqueIndex('capsule_snap_create_resources_operation_volume_unique_idx').on(
        table.operationId,
        table.blueprintVolumeName,
      ),
      uniqueIndex('capsule_snap_create_resources_provider_identity_unique_idx').on(
        table.provider,
        table.project,
        table.pool,
        table.sourceVolume,
        table.snapshotName,
      ),
      check(
        'capsule_snap_create_resources_identity_check',
        sql`(
          length(btrim(${table.project})) BETWEEN 1 AND 255
          AND length(btrim(${table.pool})) BETWEEN 1 AND 255
          AND length(btrim(${table.sourceVolume})) BETWEEN 1 AND 255
          AND length(btrim(${table.snapshotName})) BETWEEN 1 AND 255
        )`,
      ),
    ],
  )
}
