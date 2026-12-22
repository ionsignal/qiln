import { and, eq, inArray, type SQL } from 'drizzle-orm'
import { IncusError } from '../../../../errors'
import { createFailureDetails, failureCodeFromUnknown, failureMessageFromUnknown } from '../../failures'
import { toJsonObject } from '../../persistence/json'
import {
  CapsuleOperationStepStatus,
  type CapsuleOperationStepStatusValue,
  type CapsulePersistence,
  type CapsuleTables,
} from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type { CapsuleOperationEventPublisher } from '../../events'
import type { AbandonedOperationStepFailureInput, CapsuleOperationStepInput } from './types'

const ABANDONABLE_STATUSES = [CapsuleOperationStepStatus.PENDING, CapsuleOperationStepStatus.RUNNING] as const

interface StepUpdate {
  status: CapsuleOperationStepStatusValue
  updatedAt: Date
  completedAt?: Date
  failedAt?: Date
  failureCode?: string
  failureMessage?: string
  failureDetails?: Record<string, unknown> | null
}

/**
 * Persistence boundary for operation-step accounting.
 *
 * Step rows are durable inspection records. They are not resumable checkpoints,
 * queue jobs, leases, retries, or authority to skip existing work. Every
 * committed transition publishes one best-effort invalidation hint.
 */
export class CapsuleOperationStepStore<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(
    private readonly persistence: CapsulePersistence<TDatabase, TTables>,
    private readonly events: CapsuleOperationEventPublisher,
  ) {}

  /**
   * Records a step as running. The unique (operation, step key) index rejects
   * a second attempt, so an existing row can never be resumed or skipped.
   */
  public async begin(input: CapsuleOperationStepInput): Promise<string> {
    const steps = this.persistence.tables.capsuleOperationSteps
    const now = new Date()
    const [step] = await this.persistence.db
      .insert(steps)
      .values({
        operationId: input.operationId,
        capsuleId: input.capsuleId,
        ownerId: input.ownerId,
        stepKey: input.stepKey,
        status: CapsuleOperationStepStatus.RUNNING,
        metadata:
          input.metadata === undefined ? undefined : toJsonObject(input.metadata, 'capsule operation step metadata'),
        startedAt: now,
        updatedAt: now,
      })
      .returning(this.identity())
    if (!step) {
      throw new IncusError('Failed to record capsule operation step.', 'API_ERROR', {
        operationId: input.operationId,
        stepKey: input.stepKey,
      })
    }
    this.events.publishStepChanged(step)
    return step.id
  }

  public async complete(stepId: string): Promise<void> {
    const now = new Date()
    await this.finish(stepId, {
      status: CapsuleOperationStepStatus.COMPLETED,
      completedAt: now,
      updatedAt: now,
    })
  }

  public async fail(stepId: string, error: unknown, context?: Record<string, unknown>): Promise<void> {
    const now = new Date()
    const details = createFailureDetails(error, context)
    await this.finish(stepId, {
      status: CapsuleOperationStepStatus.FAILED,
      failedAt: now,
      updatedAt: now,
      failureCode: failureCodeFromUnknown(error),
      failureMessage: failureMessageFromUnknown(error, 'Unknown capsule operation step failure.'),
      failureDetails:
        details === undefined ? null : toJsonObject(details, 'capsule operation step failure details'),
    })
  }

  /**
   * Fails remaining nonterminal steps after an abandoned operation's aggregate
   * classification has committed. Callers must not roll back or alter that
   * classification if this accounting update fails.
   */
  public async failAbandoned(input: AbandonedOperationStepFailureInput): Promise<void> {
    const steps = this.persistence.tables.capsuleOperationSteps
    const now = new Date()
    await this.write(and(eq(steps.operationId, input.operationId), inArray(steps.status, ABANDONABLE_STATUSES)), {
      status: CapsuleOperationStepStatus.FAILED,
      failedAt: now,
      updatedAt: now,
      failureCode: input.failureCode,
      failureMessage: input.failureMessage,
      failureDetails: toJsonObject({ context: input.context }, 'abandoned capsule operation step failure details'),
    })
  }

  /**
   * Only a running step may reach a terminal outcome.
   */
  private async finish(stepId: string, update: StepUpdate): Promise<void> {
    const steps = this.persistence.tables.capsuleOperationSteps
    const rows = await this.write(
      and(eq(steps.id, stepId), eq(steps.status, CapsuleOperationStepStatus.RUNNING)),
      update,
    )
    if (rows.length !== 1) {
      throw new IncusError(`Failed to persist capsule operation step '${update.status}' state.`, 'CONFLICT', {
        stepId,
      })
    }
  }

  private async write(where: SQL | undefined, update: StepUpdate) {
    const steps = this.persistence.tables.capsuleOperationSteps
    const rows = await this.persistence.db.update(steps).set(update).where(where).returning(this.identity())
    for (const row of rows) {
      this.events.publishStepChanged(row)
    }
    return rows
  }

  private identity() {
    const steps = this.persistence.tables.capsuleOperationSteps
    return {
      id: steps.id,
      ownerId: steps.ownerId,
      capsuleId: steps.capsuleId,
      operationId: steps.operationId,
      stepKey: steps.stepKey,
      stepStatus: steps.status,
    }
  }
}
