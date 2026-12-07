import { sql } from 'drizzle-orm'
import { check, index, pgEnum, pgTable, timestamp, uuid, type PgColumn } from 'drizzle-orm/pg-core'
import { SshAccessBlockReasonValues, SshAccessStateValues } from '@qiln/core/server'

export const sshAccessStateEnum = pgEnum('ssh_access_state', SshAccessStateValues)
export const sshAccessBlockReasonEnum = pgEnum('ssh_access_block_reason', SshAccessBlockReasonValues)

/**
 * Host-owned per-capsule SSH access fence.
 *
 * Newly created capsules must receive one explicit blocked row. Enablement may
 * update an existing blocked row only; Host policy must never silently create
 * an enabled fence. Revocation may insert a blocked row when none exists so
 * lifecycle safety paths fail closed.
 *
 * Capsule ownership remains authoritative through the capsule relation rather
 * than denormalized access-row columns.
 */
export function createAccessTable(capsuleId: PgColumn) {
  return pgTable(
    'ssh_capsule_access',
    {
      capsuleId: uuid('capsule_id')
        .primaryKey()
        .references(() => capsuleId, {
          onDelete: 'restrict',
        }),
      state: sshAccessStateEnum('state').notNull().default('blocked'),
      blockReason: sshAccessBlockReasonEnum('block_reason'),
      enabledAt: timestamp('enabled_at', {
        withTimezone: true,
        mode: 'date',
        precision: 3,
      }),
      blockedAt: timestamp('blocked_at', {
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
      updatedAt: timestamp('updated_at', {
        withTimezone: true,
        mode: 'date',
        precision: 3,
      })
        .notNull()
        .defaultNow(),
    },
    table => [
      index('ssh_capsule_access_state_idx').on(table.state),
      check(
        'ssh_capsule_access_state_check',
        sql`(
          (
            ${table.state} = 'enabled'
            AND ${table.blockReason} IS NULL
            AND ${table.enabledAt} IS NOT NULL
          )
          OR
          (
            ${table.state} = 'blocked'
            AND ${table.blockReason} IS NOT NULL
            AND ${table.blockedAt} IS NOT NULL
          )
        )`,
      ),
      check(
        'ssh_capsule_access_timestamp_check',
        sql`(
          ${table.enabledAt} IS NULL
          OR ${table.enabledAt} >= ${table.createdAt}
        )
        AND
        (
          ${table.blockedAt} IS NULL
          OR ${table.blockedAt} >= ${table.createdAt}
        )`,
      ),
    ],
  )
}
