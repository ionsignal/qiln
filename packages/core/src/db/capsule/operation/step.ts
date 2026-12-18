import { index, jsonb, pgEnum, pgTable, text, uniqueIndex, type PgColumn } from 'drizzle-orm/pg-core'
import { CapsuleOperationStepStatusValues } from '../../../schemas'
import { foreign, primaryId, timestampMs, timestamps } from '../columns'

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
) {
  return pgTable(
    'capsule_operation_steps',
    {
      id: primaryId(),
      operationId: foreign.required('operation_id', operationIdColumn, 'cascade'),
      capsuleId: foreign.required('capsule_id', capsuleIdColumn, 'cascade'),
      ownerId: foreign.required('owner_id', ownerIdColumn, 'cascade'),
      stepKey: text('step_key').notNull(),
      status: capsuleOperationStepStatusEnum('status').notNull().default('pending'),
      metadata: jsonb('metadata').$type<Record<string, unknown>>(),
      startedAt: timestampMs('started_at'),
      completedAt: timestampMs('completed_at'),
      failedAt: timestampMs('failed_at'),
      failureCode: text('failure_code'),
      failureMessage: text('failure_message'),
      failureDetails: jsonb('failure_details').$type<Record<string, unknown>>(),
      ...timestamps(),
    },
    table => [
      index('capsule_operation_steps_operation_idx').on(table.operationId),
      index('capsule_operation_steps_capsule_idx').on(table.capsuleId),
      index('capsule_operation_steps_owner_status_idx').on(table.ownerId, table.status),
      uniqueIndex('capsule_operation_steps_operation_key_unique_idx').on(table.operationId, table.stepKey),
    ],
  )
}
