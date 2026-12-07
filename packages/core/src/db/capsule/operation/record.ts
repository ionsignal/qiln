import { sql } from 'drizzle-orm'
import {
  boolean,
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
import { CapsuleActorTypeValues, CapsuleOperationStatusValues, CapsuleOperationTypeValues } from '../../../schemas'
import { foreign } from '../foreign'

export const capsuleActorTypeEnum = pgEnum('capsule_actor_type', CapsuleActorTypeValues)
export const capsuleOperationTypeEnum = pgEnum('capsule_operation_type', CapsuleOperationTypeValues)
export const capsuleOperationStatusEnum = pgEnum('capsule_operation_status', CapsuleOperationStatusValues)

/**
 * Durable control-plane operation ledger.
 *
 * Every operation targets exactly one capsule. Create's immutable input lives
 * on the capsule row. Destroy's plan lives in a one-to-one extension keyed by
 * `operation_id`; destroy force policy and its audit evidence remain on this
 * row so execution and abandonment can reload them without that extension.
 *
 * Acceptance precedes execution. `providerMutationStartedAt` is the operation
 * fence written before the first provider mutation, allowing a restarted Worker
 * to distinguish safe pre-provider failure from provider-state uncertainty.
 *
 * Actor provenance is immutable acceptance-time evidence. Actor IDs are
 * polymorphic references rather than foreign keys so audit history survives
 * principal retirement.
 */
export function createCapsuleOperationsTable(ownerIdColumn: PgColumn, capsuleIdColumn: PgColumn) {
  return pgTable(
    'capsule_operations',
    {
      id: uuid('id')
        .primaryKey()
        .default(sql`uuidv7()`),
      ownerId: foreign.required('owner_id', ownerIdColumn, 'cascade'),
      actorType: capsuleActorTypeEnum('actor_type').notNull(),
      actorId: uuid('actor_id').notNull(),
      capsuleId: foreign.required('capsule_id', capsuleIdColumn, 'cascade'),
      type: capsuleOperationTypeEnum('type').notNull(),
      status: capsuleOperationStatusEnum('status').notNull().default('accepted'),
      idempotencyKey: uuid('idempotency_key').notNull(),
      requestHash: text('request_hash').notNull(),
      destroyForce: boolean('destroy_force').notNull().default(false),
      destroyForceReason: text('destroy_force_reason'),
      destroyForceAcknowledged: boolean('destroy_force_acknowledged').notNull().default(false),
      acceptedAt: timestamp('accepted_at', {
        withTimezone: true,
        mode: 'date',
      })
        .notNull()
        .defaultNow(),
      executionStartedAt: timestamp('execution_started_at', {
        withTimezone: true,
        mode: 'date',
      }),
      providerMutationStartedAt: timestamp('provider_mutation_started_at', {
        withTimezone: true,
        mode: 'date',
      }),
      completedAt: timestamp('completed_at', {
        withTimezone: true,
        mode: 'date',
      }),
      failedAt: timestamp('failed_at', {
        withTimezone: true,
        mode: 'date',
      }),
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
      index('capsule_operations_owner_status_idx').on(table.ownerId, table.status),
      index('capsule_operations_actor_idx').on(table.actorType, table.actorId),
      index('capsule_operations_capsule_status_idx').on(table.capsuleId, table.status),
      index('capsule_operations_provider_mutation_started_idx').on(table.providerMutationStartedAt),
      uniqueIndex('capsule_operations_owner_idempotency_key_unique_idx').on(table.ownerId, table.idempotencyKey),
      uniqueIndex('capsule_operations_capsule_nonterminal_unique_idx')
        .on(table.capsuleId)
        .where(sql`${table.status} IN ('accepted', 'running')`),
      uniqueIndex('capsule_operations_capsule_create_unique_idx')
        .on(table.capsuleId)
        .where(sql`${table.type} = 'create'`),
      check(
        'capsule_operations_destroy_force_check',
        sql`(
          (
            ${table.destroyForce} = false
            AND ${table.destroyForceReason} IS NULL
            AND ${table.destroyForceAcknowledged} = false
          )
          OR
          (
            ${table.type} = 'destroy'
            AND ${table.destroyForce} = true
            AND ${table.destroyForceReason} IS NOT NULL
            AND length(btrim(${table.destroyForceReason})) BETWEEN 1 AND 2000
            AND ${table.destroyForceReason} = btrim(${table.destroyForceReason})
            AND ${table.destroyForceAcknowledged} = true
          )
        )`,
      ),
    ],
  )
}
