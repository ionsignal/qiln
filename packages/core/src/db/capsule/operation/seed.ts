import { sql } from 'drizzle-orm'
import { check, index, jsonb, pgEnum, pgTable, text, uniqueIndex, type PgColumn } from 'drizzle-orm/pg-core'
import { CapsuleSeedRoleValues, type CapsuleBlueprintIdentifier, type SeedPublishedSource } from '../../../schemas'
import { foreign, timestampMs } from '../columns'

export const capsuleSeedRoleEnum = pgEnum('capsule_seed_role', CapsuleSeedRoleValues)

/**
 * Immutable association between one recipe-backed create and one build attempt.
 *
 * Builders retain their original installation volume. Consumers clone only the
 * published source recorded here. A waiter resolves its source exactly once
 * without rewriting the capsule's accepted volume sources or changing builds.
 *
 * Forks never receive a binding.
 */
export function createCapsuleSeedBindingsTable(operationIdColumn: PgColumn, buildIdColumn: PgColumn) {
  return pgTable(
    'capsule_seed_bindings',
    {
      operationId: foreign.primary('operation_id', operationIdColumn, 'restrict'),
      buildId: foreign.required('build_id', buildIdColumn, 'restrict'),
      volumeName: text('volume_name').$type<CapsuleBlueprintIdentifier>().notNull(),
      role: capsuleSeedRoleEnum('role').notNull(),
      sourcePin: jsonb('source_pin').$type<SeedPublishedSource>(),
      acceptedAt: timestampMs('accepted_at').notNull().defaultNow(),
      resolvedAt: timestampMs('resolved_at'),
      personalizationIntentAt: timestampMs('personalization_intent_at'),
      personalizedAt: timestampMs('personalized_at'),
    },
    table => [
      index('capsule_seed_bindings_build_idx').on(table.buildId),
      uniqueIndex('capsule_seed_bindings_builder_unique_idx')
        .on(table.buildId)
        .where(sql`${table.role} = 'builder'`),
      check('capsule_seed_bindings_volume_check', sql`length(btrim(${table.volumeName})) BETWEEN 1 AND 100`),
      check(
        'capsule_seed_bindings_resolution_check',
        sql`(
          (
            ${table.sourcePin} IS NULL
            AND ${table.resolvedAt} IS NULL
            AND ${table.role} IN ('builder', 'waiter')
          )
          OR (
            ${table.sourcePin} IS NOT NULL
            AND jsonb_typeof(${table.sourcePin}) = 'object'
            AND ${table.resolvedAt} IS NOT NULL
            AND ${table.resolvedAt} >= ${table.acceptedAt}
            AND ${table.role} IN ('waiter', 'hit')
          )
        )`,
      ),
      check(
        'capsule_seed_bindings_personalization_check',
        sql`(
          (
            ${table.personalizationIntentAt} IS NULL
            AND ${table.personalizedAt} IS NULL
          )
          OR (
            ${table.personalizationIntentAt} IS NOT NULL
            AND ${table.personalizationIntentAt} >= ${table.acceptedAt}
            AND (
              ${table.role} = 'builder'
              OR (
                ${table.resolvedAt} IS NOT NULL
                AND ${table.personalizationIntentAt} >= ${table.resolvedAt}
              )
            )
            AND (
              ${table.personalizedAt} IS NULL
              OR ${table.personalizedAt} >= ${table.personalizationIntentAt}
            )
          )
        )`,
      ),
    ],
  )
}
