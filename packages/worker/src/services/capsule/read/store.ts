import { and, asc, desc, eq, inArray, notInArray } from 'drizzle-orm'
import {
  CapsuleOperationNonterminalStatusValues as nonterminalStatuses,
  type CapsulePersistence,
  type CapsuleTables,
  type CapsuleTransaction,
} from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { IncusError } from '../../../errors'
import type { CapsuleReadScope, CapsuleRow, OperationRow, PreviewRow } from './types'

/**
 * Dashboard reads share one statement snapshot across their batched queries
 * without blocking capsule mutations.
 */
export class CapsuleReadStore<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(private readonly persistence: CapsulePersistence<TDatabase, TTables>) {}

  public async read<TResult>(action: (tx: CapsuleTransaction<TDatabase>) => Promise<TResult>): Promise<TResult> {
    return await this.persistence.db.transaction(action, {
      isolationLevel: 'repeatable read',
      accessMode: 'read only',
    })
  }

  public async list(tx: CapsuleTransaction<TDatabase>, ownerId: string): Promise<CapsuleReadScope[]> {
    const capsules = this.persistence.tables.capsules
    const rows = await tx
      .select()
      .from(capsules)
      .where(eq(capsules.ownerId, ownerId))
      .orderBy(asc(capsules.createdAt), asc(capsules.id))
    if (rows.length === 0) {
      return []
    }
    const ids = rows.map(capsule => capsule.id)
    const current = Map.groupBy(await this.current(tx, ids), operation => operation.capsuleId)
    const outcomes = new Map((await this.outcomes(tx, ids)).map(operation => [operation.capsuleId, operation]))
    const previews = Map.groupBy(await this.previews(tx, ids), preview => preview.capsuleId)
    return rows.map(capsule =>
      this.scope(capsule, current.get(capsule.id) ?? [], outcomes.get(capsule.id) ?? null, previews.get(capsule.id) ?? []),
    )
  }

  public async detail(tx: CapsuleTransaction<TDatabase>, ownerId: string, capsuleId: string): Promise<CapsuleReadScope> {
    const capsules = this.persistence.tables.capsules
    const [capsule] = await tx
      .select()
      .from(capsules)
      .where(and(eq(capsules.id, capsuleId), eq(capsules.ownerId, ownerId)))
      .limit(1)
    if (!capsule) {
      throw new IncusError('Capsule not found or access denied.', 'NOT_FOUND', {
        capsuleId,
      })
    }
    const current = await this.current(tx, [capsule.id])
    const [outcome = null] = await this.outcomes(tx, [capsule.id])
    return this.scope(capsule, current, outcome, await this.previews(tx, [capsule.id]))
  }

  private async current(tx: CapsuleTransaction<TDatabase>, capsuleIds: string[]): Promise<OperationRow[]> {
    const operations = this.persistence.tables.capsuleOperations
    return await tx
      .select()
      .from(operations)
      .where(and(inArray(operations.capsuleId, capsuleIds), inArray(operations.status, nonterminalStatuses)))
      .orderBy(asc(operations.acceptedAt), asc(operations.id))
  }

  private async outcomes(tx: CapsuleTransaction<TDatabase>, capsuleIds: string[]): Promise<OperationRow[]> {
    const operations = this.persistence.tables.capsuleOperations
    return await tx
      .selectDistinctOn([operations.capsuleId])
      .from(operations)
      .where(
        and(inArray(operations.capsuleId, capsuleIds), notInArray(operations.status, [...nonterminalStatuses])),
      )
      .orderBy(asc(operations.capsuleId), desc(operations.acceptedAt), desc(operations.id))
  }

  private async previews(tx: CapsuleTransaction<TDatabase>, capsuleIds: string[]): Promise<PreviewRow[]> {
    const previews = this.persistence.tables.capsulePreviews
    return await tx
      .select()
      .from(previews)
      .where(inArray(previews.capsuleId, capsuleIds))
      .orderBy(asc(previews.applicationName), asc(previews.id))
  }

  private scope(
    capsule: CapsuleRow,
    current: OperationRow[],
    outcome: OperationRow | null,
    previews: PreviewRow[],
  ): CapsuleReadScope {
    if (current.length > 1) {
      throw new IncusError('Capsule has multiple nonterminal operations.', 'CONFLICT', {
        capsuleId: capsule.id,
      })
    }
    const operation = current[0] ?? null
    const foreign = [operation, outcome, ...previews].find(record => record !== null && record.ownerId !== capsule.ownerId)
    if (foreign) {
      throw new IncusError('Capsule evidence does not match capsule ownership.', 'CONFLICT', {
        capsuleId: capsule.id,
        recordId: foreign.id,
      })
    }
    return {
      capsule,
      outcome,
      previews,
      current: operation,
    }
  }
}
