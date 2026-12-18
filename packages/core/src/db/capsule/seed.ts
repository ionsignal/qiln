import { sql } from 'drizzle-orm'
import { bigint, check, index, jsonb, pgEnum, pgTable, text, uniqueIndex, uuid, type PgColumn } from 'drizzle-orm/pg-core'
import {
  SeedBuildStatusValues,
  type CapsuleVolumePin,
  type SeedBuildDigest,
  type SeedBuildIdentity,
  type SeedPublishedSource,
  type SeedRecipeFiles,
} from '../../schemas'
import { foreign, timestampMs } from './columns'

export const seedBuildStatusEnum = pgEnum('seed_build_status', SeedBuildStatusValues)

/**
 * One independently accounted attempt to publish a shared installation.
 *
 * The originating create operation supplies provenance, not ownership of the
 * published artifact. Neither capsule compensation nor capsule destruction
 * owns the destination volume or its snapshot.
 *
 * Only a proven-safe failed attempt releases its logical identity. An
 * unresolved or published artifact must never silently become a cache miss.
 */
export function createSeedBuildsTable(operationIdColumn: PgColumn) {
  return pgTable(
    'seed_builds',
    {
      id: uuid('id').primaryKey(),
      builderOperationId: foreign.required('builder_operation_id', operationIdColumn, 'restrict'),
      digest: text('digest').$type<SeedBuildDigest>().notNull(),
      identity: jsonb('identity').$type<SeedBuildIdentity>().notNull(),
      files: jsonb('files').$type<SeedRecipeFiles>().notNull(),
      project: text('project').notNull(),
      pool: text('pool').notNull(),
      volume: text('volume').notNull(),
      snapshot: text('snapshot').notNull(),
      volumeQuotaBytes: bigint('volume_quota_bytes', { mode: 'number' }).notNull(),
      status: seedBuildStatusEnum('status').notNull().default('building'),
      acceptedAt: timestampMs('accepted_at').notNull().defaultNow(),
      installationOperationId: uuid('installation_operation_id'),
      installedAt: timestampMs('installed_at'),
      copySource: jsonb('copy_source').$type<CapsuleVolumePin>(),
      copyIntentAt: timestampMs('copy_intent_at'),
      volumeCreatedAt: text('volume_created_at'),
      copiedAt: timestampMs('copied_at'),
      snapshotIntentAt: timestampMs('snapshot_intent_at'),
      sourcePin: jsonb('source_pin').$type<SeedPublishedSource>(),
      publishedAt: timestampMs('published_at'),
      failedAt: timestampMs('failed_at'),
      failureCode: text('failure_code'),
      failureMessage: text('failure_message'),
      failureDetails: jsonb('failure_details').$type<Record<string, unknown>>(),
    },
    table => [
      uniqueIndex('seed_builds_builder_operation_unique_idx').on(table.builderOperationId),
      uniqueIndex('seed_builds_protected_digest_unique_idx')
        .on(table.digest)
        .where(sql`${table.status} <> 'failed'`),
      uniqueIndex('seed_builds_provider_volume_unique_idx').on(table.project, table.pool, table.volume),
      index('seed_builds_pool_status_idx').on(table.pool, table.status),
      check('seed_builds_digest_check', sql`${table.digest} ~ '^sha256:[a-f0-9]{64}$'`),
      check(
        'seed_builds_identity_check',
        sql`(
          jsonb_typeof(${table.identity}) = 'object'
          AND jsonb_typeof(${table.files}) = 'object'
          AND ${table.project} = 'default'
          AND length(btrim(${table.pool})) BETWEEN 1 AND 255
          AND ${table.volume} = 'qiln-seed-' || ${table.id}::text
          AND ${table.snapshot} = 'ready'
          AND ${table.volumeQuotaBytes} BETWEEN 1 AND 9007199254740991
        )`,
      ),
      check(
        'seed_builds_installation_check',
        sql`(
          (${table.installationOperationId} IS NULL) = (${table.installedAt} IS NULL)
          AND (${table.installedAt} IS NULL OR ${table.installedAt} >= ${table.acceptedAt})
        )`,
      ),
      check(
        'seed_builds_copy_check',
        sql`(
          (
            ${table.copyIntentAt} IS NULL
            AND ${table.copySource} IS NULL
          )
          OR (
            ${table.copyIntentAt} IS NOT NULL
            AND ${table.installedAt} IS NOT NULL
            AND ${table.copyIntentAt} >= ${table.installedAt}
            AND ${table.copySource} IS NOT NULL
            AND jsonb_typeof(${table.copySource}) = 'object'
            AND (${table.copySource}->>'pool') IS NOT DISTINCT FROM ${table.pool}
            AND (${table.copySource}->>'project') IS NOT NULL
            AND (${table.copySource}->>'project') <> ${table.project}
          )
        )`,
      ),
      check(
        'seed_builds_copy_completion_check',
        sql`(
          (
            ${table.copiedAt} IS NULL
            AND ${table.volumeCreatedAt} IS NULL
          )
          OR (
            ${table.copiedAt} IS NOT NULL
            AND ${table.copyIntentAt} IS NOT NULL
            AND ${table.copiedAt} >= ${table.copyIntentAt}
            AND ${table.volumeCreatedAt} IS NOT NULL
            AND length(${table.volumeCreatedAt}) > 0
          )
        )`,
      ),
      check(
        'seed_builds_snapshot_intent_check',
        sql`(
          ${table.snapshotIntentAt} IS NULL
          OR (
            ${table.copiedAt} IS NOT NULL
            AND ${table.snapshotIntentAt} >= ${table.copiedAt}
          )
        )`,
      ),
      check(
        'seed_builds_publication_check',
        sql`(
          (
            ${table.status} <> 'ready'
            AND ${table.publishedAt} IS NULL
            AND ${table.sourcePin} IS NULL
          )
          OR (
            ${table.status} = 'ready'
            AND ${table.publishedAt} IS NOT NULL
            AND ${table.snapshotIntentAt} IS NOT NULL
            AND ${table.publishedAt} >= ${table.snapshotIntentAt}
            AND ${table.sourcePin} IS NOT NULL
            AND jsonb_typeof(${table.sourcePin}) = 'object'
            AND (${table.sourcePin}->>'project') IS NOT DISTINCT FROM ${table.project}
            AND (${table.sourcePin}->>'pool') IS NOT DISTINCT FROM ${table.pool}
            AND (${table.sourcePin}->>'volume') IS NOT DISTINCT FROM ${table.volume}
            AND (${table.sourcePin}->>'snapshot') IS NOT DISTINCT FROM ${table.snapshot}
            AND (${table.sourcePin}->>'createdAt') IS NOT NULL
          )
        )`,
      ),
      check(
        'seed_builds_status_check',
        sql`(
          (${table.status} = 'building' AND ${table.copyIntentAt} IS NULL)
          OR (${table.status} = 'publishing' AND ${table.copyIntentAt} IS NOT NULL)
          OR ${table.status} = 'ready'
          OR (${table.status} = 'failed' AND ${table.copyIntentAt} IS NULL)
          OR ${table.status} = 'cleanup_required'
        )`,
      ),
      check(
        'seed_builds_failure_check',
        sql`(
          (
            ${table.status} IN ('failed', 'cleanup_required')
            AND ${table.failedAt} IS NOT NULL
            AND ${table.failedAt} >= ${table.acceptedAt}
            AND ${table.failureCode} IS NOT NULL
            AND ${table.failureMessage} IS NOT NULL
            AND ${table.failureDetails} IS NOT NULL
            AND jsonb_typeof(${table.failureDetails}) = 'object'
          )
          OR (
            ${table.status} NOT IN ('failed', 'cleanup_required')
            AND ${table.failedAt} IS NULL
            AND ${table.failureCode} IS NULL
            AND ${table.failureMessage} IS NULL
            AND ${table.failureDetails} IS NULL
          )
        )`,
      ),
    ],
  )
}
