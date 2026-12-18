import { and, asc, eq, inArray } from 'drizzle-orm'
import {
  CapsuleOperationNonterminalStatusValues,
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
    const operations = Map.groupBy(await this.operations(tx, ids), operation => operation.capsuleId)
    const previews = Map.groupBy(await this.previews(tx, ids), preview => preview.capsuleId)
    return rows.map(capsule => this.scope(capsule, operations.get(capsule.id) ?? [], previews.get(capsule.id) ?? []))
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
    return this.scope(capsule, await this.operations(tx, [capsule.id]), await this.previews(tx, [capsule.id]))
  }

  private async operations(tx: CapsuleTransaction<TDatabase>, capsuleIds: string[]): Promise<OperationRow[]> {
    const operations = this.persistence.tables.capsuleOperations
    return await tx
      .select()
      .from(operations)
      .where(and(inArray(operations.capsuleId, capsuleIds), inArray(operations.status, CapsuleOperationNonterminalStatusValues)))
      .orderBy(asc(operations.acceptedAt), asc(operations.id))
  }

  private async previews(tx: CapsuleTransaction<TDatabase>, capsuleIds: string[]): Promise<PreviewRow[]> {
    const previews = this.persistence.tables.capsulePreviews
    return await tx
      .select()
      .from(previews)
      .where(inArray(previews.capsuleId, capsuleIds))
      .orderBy(asc(previews.applicationName), asc(previews.id))
  }

  private scope(capsule: CapsuleRow, operations: OperationRow[], previews: PreviewRow[]): CapsuleReadScope {
    if (operations.length > 1) {
      throw new IncusError('Capsule has multiple nonterminal operations.', 'CONFLICT', {
        capsuleId: capsule.id,
      })
    }
    const operation = operations[0] ?? null
    if (operation && operation.ownerId !== capsule.ownerId) {
      throw new IncusError('Current operation does not match capsule ownership.', 'CONFLICT', {
        capsuleId: capsule.id,
        operationId: operation.id,
      })
    }
    const foreign = previews.find(preview => preview.ownerId !== capsule.ownerId)
    if (foreign) {
      throw new IncusError('Preview does not match capsule ownership.', 'CONFLICT', {
        capsuleId: capsule.id,
        previewId: foreign.id,
      })
    }
    return {
      capsule,
      operation,
      previews,
    }
  }
}
