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
  CapsuleLifecycleStatusValues,
  CapsuleRuntimeStatusValues,
  type CapsuleBlueprintPin,
  type CapsulePlacementPin,
  type CapsuleResourceInventoryDigest,
  type CapsuleRootfsImagePin,
  type CapsuleVolumeSourcePins,
} from '../../schemas'
import { foreign } from './foreign'

export const capsuleLifecycleStatusEnum = pgEnum('capsule_lifecycle_status', CapsuleLifecycleStatusValues)

/**
 * Runtime state exists only while the capsule is active. `snapshotting`,
 * `starting`, and `stopping` are the aggregate mutation fences for their
 * operations.
 */
export const capsuleRuntimeStatusEnum = pgEnum('capsule_runtime_status', CapsuleRuntimeStatusValues)

/**
 * Creates the durable capsule table: identity, lifecycle, runtime, and the
 * immutable creation input.
 *
 * `blueprintPin`, `rootfsImagePin`, `placementPin`, and `volumeSources` are
 * written once at create acceptance and never updated. Operations and snapshots
 * reference them instead of copying them, so every snapshot of a capsule can be
 * restored with the same pins. The placement pin, not the live host bindings, is
 * the authority for the pool, bind paths, and quota of this capsule.
 *
 * Destroyed, creation-failed, and cleanup-required capsules remain durable for
 * audit. Names are unique per owner among capsules that can still be named;
 * identity and provider names derive from the UUID, never the name.
 */
export function createCapsulesTable(ownerIdColumn: PgColumn) {
  return pgTable(
    'capsules',
    {
      id: uuid('id')
        .primaryKey()
        .default(sql`uuidv7()`),
      ownerId: foreign.required('owner_id', ownerIdColumn, 'cascade'),
      name: text('name').notNull(),
      lifecycleStatus: capsuleLifecycleStatusEnum('lifecycle_status').notNull().default('provisioning'),
      runtimeStatus: capsuleRuntimeStatusEnum('runtime_status'),
      runtimeIp: text('runtime_ip'),
      runtimeErrorCode: text('runtime_error_code'),
      runtimeErrorMessage: text('runtime_error_message'),
      runtimeErrorDetails: jsonb('runtime_error_details').$type<Record<string, unknown>>(),
      runtimeErrorAt: timestamp('runtime_error_at', {
        withTimezone: true,
        mode: 'date',
      }),
      cpu: text('cpu').notNull(),
      memory: text('memory').notNull(),
      blueprintPin: jsonb('blueprint_pin').$type<CapsuleBlueprintPin>().notNull(),
      rootfsImagePin: jsonb('rootfs_image_pin').$type<CapsuleRootfsImagePin>().notNull(),
      placementPin: jsonb('placement_pin').$type<CapsulePlacementPin>().notNull(),
      volumeSources: jsonb('volume_sources').$type<CapsuleVolumeSourcePins>().notNull(),
      resourceInventoryDigest: text('resource_inventory_digest').$type<CapsuleResourceInventoryDigest>(),
      destroyedAt: timestamp('destroyed_at', {
        withTimezone: true,
        mode: 'date',
      }),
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
      index('capsules_owner_idx').on(table.ownerId),
      index('capsules_owner_lifecycle_status_idx').on(table.ownerId, table.lifecycleStatus),
      uniqueIndex('capsules_owner_name_unique_idx')
        .on(table.ownerId, table.name)
        .where(sql`${table.lifecycleStatus} NOT IN ('destroyed', 'creation_failed')`),
      check(
        'capsules_destroyed_timestamp_check',
        sql`(
          (${table.lifecycleStatus} = 'destroyed' AND ${table.destroyedAt} IS NOT NULL)
          OR
          (${table.lifecycleStatus} <> 'destroyed' AND ${table.destroyedAt} IS NULL)
        )`,
      ),
      check(
        'capsules_runtime_status_check',
        sql`(${table.lifecycleStatus} = 'active') = (${table.runtimeStatus} IS NOT NULL)`,
      ),
      check(
        'capsules_runtime_ip_check',
        sql`(
          ${table.runtimeIp} IS NULL
          OR COALESCE(${table.runtimeStatus} IN ('starting', 'online', 'stopping', 'error'), false)
        )`,
      ),
      check(
        'capsules_runtime_error_details_check',
        sql`(
          ${table.runtimeStatus} IS DISTINCT FROM 'error'
          OR (
            ${table.runtimeErrorCode} IS NOT NULL
            AND ${table.runtimeErrorMessage} IS NOT NULL
            AND ${table.runtimeErrorDetails} IS NOT NULL
            AND ${table.runtimeErrorAt} IS NOT NULL
          )
        )`,
      ),
    ],
  )
}
