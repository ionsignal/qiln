import { sql } from 'drizzle-orm'
import { check, jsonb, pgTable, text, timestamp, type PgColumn } from 'drizzle-orm/pg-core'
import { foreign } from '../foreign'
import type { SeedRecipeDigest, SeedRecipeFiles } from '../../../schemas'

/**
 * Immutable seed recipe accepted with one create operation.
 *
 * Files are persisted verbatim so execution never rereads the mutable catalog.
 * `installedAt` records confirmed successful installation and is required
 * before the create can complete. Forks restore an installed volume and never
 * carry a row.
 */
export function createCapsuleRecipeInstallsTable(operationIdColumn: PgColumn) {
  return pgTable(
    'capsule_recipe_installs',
    {
      operationId: foreign.primary('operation_id', operationIdColumn, 'restrict'),
      digest: text('digest').$type<SeedRecipeDigest>().notNull(),
      files: jsonb('files').$type<SeedRecipeFiles>().notNull(),
      acceptedAt: timestamp('accepted_at', {
        withTimezone: true,
        mode: 'date',
        precision: 3,
      })
        .notNull()
        .defaultNow(),
      installedAt: timestamp('installed_at', {
        withTimezone: true,
        mode: 'date',
        precision: 3,
      }),
    },
    table => [
      check('capsule_recipe_installs_digest_check', sql`${table.digest} ~ '^sha256:[a-f0-9]{64}$'`),
      check('capsule_recipe_installs_files_check', sql`jsonb_typeof(${table.files}) = 'object'`),
      check(
        'capsule_recipe_installs_timeline_check',
        sql`${table.installedAt} IS NULL OR ${table.installedAt} >= ${table.acceptedAt}`,
      ),
    ],
  )
}
