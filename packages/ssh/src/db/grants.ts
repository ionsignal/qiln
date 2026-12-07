import { sql } from 'drizzle-orm'
import { check, index, pgEnum, pgTable, timestamp, uniqueIndex, uuid, type PgColumn } from 'drizzle-orm/pg-core'
import { SshGrantStatusValues } from '@qiln/core/server'

export const sshGrantStatusEnum = pgEnum('ssh_grant_status', SshGrantStatusValues)

interface GrantBindings {
  userId: PgColumn
  capsuleId: PgColumn
  publicKeyId: PgColumn
}

/**
 * Admin-created binding between one registered SSH key and one capsule.
 *
 * Key-owner, capsule-owner, and binding-admin columns are immutable audit
 * evidence. Host policy must transactionally prove that they still agree with
 * the current key and capsule relations before ticket issue or redemption.
 */
export function createGrantsTable(bindings: GrantBindings) {
  return pgTable(
    'ssh_capsule_grants',
    {
      id: uuid('id')
        .primaryKey()
        .default(sql`uuidv7()`),
      publicKeyId: uuid('public_key_id')
        .notNull()
        .references(() => bindings.publicKeyId, { onDelete: 'restrict' }),
      keyOwnerUserId: uuid('key_owner_user_id')
        .notNull()
        .references(() => bindings.userId, { onDelete: 'restrict' }),
      capsuleOwnerUserId: uuid('capsule_owner_user_id')
        .notNull()
        .references(() => bindings.userId, { onDelete: 'restrict' }),
      capsuleId: uuid('capsule_id')
        .notNull()
        .references(() => bindings.capsuleId, { onDelete: 'restrict' }),
      boundByAdminUserId: uuid('bound_by_admin_user_id')
        .notNull()
        .references(() => bindings.userId, { onDelete: 'restrict' }),
      revokedByUserId: uuid('revoked_by_user_id').references(() => bindings.userId, {
        onDelete: 'restrict',
      }),
      status: sshGrantStatusEnum('status').notNull().default('active'),
      createdAt: timestamp('created_at', {
        withTimezone: true,
        mode: 'date',
        precision: 3,
      })
        .notNull()
        .defaultNow(),
      revokedAt: timestamp('revoked_at', {
        withTimezone: true,
        mode: 'date',
        precision: 3,
      }),
    },
    table => [
      index('ssh_capsule_grants_key_owner_idx').on(table.keyOwnerUserId),
      index('ssh_capsule_grants_capsule_owner_idx').on(table.capsuleOwnerUserId),
      index('ssh_capsule_grants_capsule_idx').on(table.capsuleId),
      index('ssh_capsule_grants_admin_idx').on(table.boundByAdminUserId),
      index('ssh_capsule_grants_status_idx').on(table.status),
      uniqueIndex('ssh_capsule_grants_active_key_unique_idx')
        .on(table.publicKeyId)
        .where(sql`${table.status} = 'active'`),
      check(
        'ssh_capsule_grants_state_check',
        sql`(
          (
            ${table.status} = 'active'
            AND ${table.revokedAt} IS NULL
            AND ${table.revokedByUserId} IS NULL
          )
          OR
          (
            ${table.status} = 'revoked'
            AND ${table.revokedAt} IS NOT NULL
          )
        )`,
      ),
      check(
        'ssh_capsule_grants_timestamp_check',
        sql`${table.revokedAt} IS NULL OR ${table.revokedAt} >= ${table.createdAt}`,
      ),
    ],
  )
}
