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
import {
  CapsuleResourceCleanupPolicyValues,
  CapsuleResourceStatusValues,
  CapsuleResourceTypeValues,
  type CapsuleBlueprintIdentifier,
} from '../../schemas'
import { foreign } from './foreign'

export const capsuleResourceTypeEnum = pgEnum('capsule_resource_type', CapsuleResourceTypeValues)
export const capsuleResourceStatusEnum = pgEnum('capsule_resource_status', CapsuleResourceStatusValues)
export const capsuleResourceCleanupPolicyEnum = pgEnum(
  'capsule_resource_cleanup_policy',
  CapsuleResourceCleanupPolicyValues,
)

/**
 * Durable capsule resource inventory.
 *
 * Operation provenance records which operation created and last touched a
 * resource. Destroy can delete only resources whose durable inventory, cleanup
 * policy, and provider state satisfy fail-closed ownership checks.
 *
 * Managed volumes and bind mounts retain their originating blueprint volume
 * identity. Create Snapshot must resolve every managed Blueprint volume through
 * this explicit identity rather than provider names, mount paths, or live
 * provider discovery. Bind mounts remain unversioned external configuration.
 */
export function createCapsuleResourcesTable(
  ownerIdColumn: PgColumn,
  capsuleIdColumn: PgColumn,
  operationIdColumn: PgColumn,
) {
  return pgTable(
    'capsule_resources',
    {
      id: uuid('id')
        .primaryKey()
        .default(sql`uuidv7()`),
      ownerId: foreign.required('owner_id', ownerIdColumn, 'cascade'),
      capsuleId: foreign.required('capsule_id', capsuleIdColumn, 'cascade'),
      createdByOperationId: foreign.optional('created_by_operation_id', operationIdColumn, 'set null'),
      lastOperationId: foreign.optional('last_operation_id', operationIdColumn, 'set null'),
      resourceType: capsuleResourceTypeEnum('resource_type').notNull(),
      provider: text('provider').notNull().default('incus'),
      resourceKey: text('resource_key').notNull(),
      blueprintVolumeName: text('blueprint_volume_name').$type<CapsuleBlueprintIdentifier>(),
      status: capsuleResourceStatusEnum('status').notNull().default('planned'),
      cleanupPolicy: capsuleResourceCleanupPolicyEnum('cleanup_policy').notNull(),
      metadata: jsonb('metadata').$type<Record<string, unknown>>(),
      failureCode: text('failure_code'),
      failureMessage: text('failure_message'),
      failureDetails: jsonb('failure_details').$type<Record<string, unknown>>(),
      createdAt: timestamp('created_at', {
        withTimezone: true,
        mode: 'date',
      })
        .notNull()
        .defaultNow(),
      updatedAt: timestamp('updated_at', {
        withTimezone: true,
        mode: 'date',
      })
        .notNull()
        .defaultNow(),
    },
    table => [
      index('capsule_resources_owner_idx').on(table.ownerId),
      index('capsule_resources_capsule_idx').on(table.capsuleId),
      index('capsule_resources_created_by_operation_idx').on(table.createdByOperationId),
      index('capsule_resources_last_operation_idx').on(table.lastOperationId),
      index('capsule_resources_resource_key_idx').on(table.resourceKey),
      index('capsule_resources_blueprint_volume_idx').on(table.blueprintVolumeName),
      uniqueIndex('capsule_resources_operation_key_unique_idx').on(table.createdByOperationId, table.resourceKey),
      uniqueIndex('capsule_resources_capsule_key_unique_idx').on(table.capsuleId, table.resourceKey),
      uniqueIndex('capsule_resources_capsule_blueprint_volume_unique_idx')
        .on(table.capsuleId, table.blueprintVolumeName)
        .where(sql`${table.blueprintVolumeName} IS NOT NULL`),
      check(
        'capsule_resources_blueprint_volume_check',
        sql`(
          (
            ${table.resourceType} IN ('zfs_volume', 'bind_mount')
            AND ${table.blueprintVolumeName} IS NOT NULL
          )
          OR
          (
            ${table.resourceType} NOT IN ('zfs_volume', 'bind_mount')
            AND ${table.blueprintVolumeName} IS NULL
          )
        )`,
      ),
    ],
  )
}
