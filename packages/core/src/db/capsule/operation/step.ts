import { sql } from 'drizzle-orm'
import { index, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid, type PgColumn } from 'drizzle-orm/pg-core'
import { CapsuleOperationStepStatusValues } from '../../../schemas'
import { foreign } from '../foreign'

export const capsuleOperationStepStatusEnum = pgEnum('capsule_operation_step_status', CapsuleOperationStepStatusValues)

/**
 * Durable accounting state for inline capsule operation steps.
 *
 * Step rows provide inspection visibility only. They are not queue jobs,
 * resumable checkpoints, leases, retries, or scheduler stages.
 */
export function createCapsuleOperationStepsTable(
  ownerIdColumn: PgColumn,
  capsuleIdColumn: PgColumn,
  operationIdColumn: PgColumn,
  branchIdColumn: PgColumn,
) {
  return pgTable(
    'capsule_operation_steps',
    {
      id: uuid('id')
        .primaryKey()
        .default(sql`uuidv7()`),
      operationId: foreign.required('operation_id', operationIdColumn, 'cascade'),
      capsuleId: foreign.required('capsule_id', capsuleIdColumn, 'cascade'),
      ownerId: foreign.required('owner_id', ownerIdColumn, 'cascade'),
      branchId: foreign.optional('branch_id', branchIdColumn, 'set null'),
      branchName: text('branch_name'),
      stepKey: text('step_key').notNull(),
      status: capsuleOperationStepStatusEnum('status').notNull().default('pending'),
      metadata: jsonb('metadata').$type<Record<string, unknown>>(),
      startedAt: timestamp('started_at', {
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
      index('capsule_operation_steps_operation_idx').on(table.operationId),
      index('capsule_operation_steps_capsule_idx').on(table.capsuleId),
      index('capsule_operation_steps_owner_status_idx').on(table.ownerId, table.status),
      index('capsule_operation_steps_branch_idx').on(table.branchId),
      uniqueIndex('capsule_operation_steps_operation_key_unique_idx').on(table.operationId, table.stepKey),
    ],
  )
}
