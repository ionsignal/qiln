import { sql } from 'drizzle-orm'
import { check, index, pgEnum, pgTable, timestamp, uuid, type PgColumn } from 'drizzle-orm/pg-core'
import { CapsuleLifecycleStatusValues } from '../../schemas'
import { foreign } from './foreign'

export const capsuleLifecycleStatusEnum = pgEnum('capsule_lifecycle_status', CapsuleLifecycleStatusValues)

/**
 * Creates the durable capsule aggregate table.
 *
 * Destroyed, creation-failed, and cleanup-required capsules remain durable for
 * audit rather than being physically removed.
 *
 * Normal destroy requires an active capsule with every branch offline and every
 * preview withdrawn. Force may bypass those policy checks, so the destroy
 * repository enforces them from persisted operation policy rather than from a
 * capsule-local constraint.
 *
 * TODO(capsule-naming): Add a durable user-facing capsule name/handle to this
 * aggregate. Branch names must remain scoped to a capsule and cannot serve as
 * the capsule identity once snapshot restoration exists.
 */
export function createCapsulesTable(ownerIdColumn: PgColumn) {
  return pgTable(
    'capsules',
    {
      id: uuid('id')
        .primaryKey()
        .default(sql`uuidv7()`),
      ownerId: foreign.required('owner_id', ownerIdColumn, 'cascade'),
      lifecycleStatus: capsuleLifecycleStatusEnum('lifecycle_status').notNull().default('provisioning'),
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
      check(
        'capsules_destroyed_timestamp_check',
        sql`(
          (${table.lifecycleStatus} = 'destroyed' AND ${table.destroyedAt} IS NOT NULL)
          OR
          (${table.lifecycleStatus} <> 'destroyed' AND ${table.destroyedAt} IS NULL)
        )`,
      ),
    ],
  )
}
