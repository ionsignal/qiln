import {
  toNullableIsoTimestamp,
  toOperationSummary,
  type CapsuleOperationDetail,
  type CapsuleOperationPage,
  type CapsuleTables,
} from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type { CapsuleReadStore } from './store'
import type { OperationPageRequest } from './types'

/**
 * Projects the durable operation ledger from one consistent read snapshot.
 *
 * The operation status is authoritative. Step rows are inspection records, so
 * a terminal operation may show a step that never finished. Step diagnostics
 * remain server-side; the operation failure explains the outcome.
 */
export class CapsuleOperationReadService<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(private readonly store: CapsuleReadStore<TDatabase, TTables>) {}

  public async list(ownerId: string, page: OperationPageRequest): Promise<CapsuleOperationPage> {
    return await this.store.read(async tx => {
      const { operations, nextCursor } = await this.store.history(tx, ownerId, page)
      return {
        operations: operations.map(operation => toOperationSummary(operation)),
        nextCursor,
      }
    })
  }

  public async detail(ownerId: string, operationId: string): Promise<CapsuleOperationDetail> {
    return await this.store.read(async tx => {
      const { operation, steps } = await this.store.operation(tx, ownerId, operationId)
      return {
        ...toOperationSummary(operation),
        observedAt: new Date().toISOString(),
        steps: steps.map(step => ({
          key: step.stepKey,
          status: step.status,
          startedAt: toNullableIsoTimestamp(step.startedAt, 'startedAt'),
          completedAt: toNullableIsoTimestamp(step.completedAt, 'completedAt'),
          failedAt: toNullableIsoTimestamp(step.failedAt, 'failedAt'),
        })),
      }
    })
  }
}
