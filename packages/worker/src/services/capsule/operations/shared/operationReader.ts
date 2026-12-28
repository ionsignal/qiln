import { and, asc, eq, inArray } from 'drizzle-orm'
import {
  CapsuleActorReferenceSchema,
  CapsuleOperationNonterminalStatusValues,
  type CapsulePersistence,
  type CapsuleTables,
} from '@qiln/core/server'
import type { CapsuleOperationTransitionOutput, PersistedCapsuleOperation } from './types'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'

export type WaitingCapsuleOperation = Pick<CapsuleOperationTransitionOutput, 'ownerId' | 'capsuleId' | 'operationId'>

/**
 * Generic read-only access to durable capsule operations.
 */
export class CapsuleOperationReader<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(private readonly persistence: CapsulePersistence<TDatabase, TTables>) {}

  public async loadById(operationId: string): Promise<PersistedCapsuleOperation | null> {
    const db = this.persistence.db
    const persistence = this.persistence.tables.capsuleOperations
    const [operation] = await db.select().from(persistence).where(eq(persistence.id, operationId)).limit(1)
    return operation ? this.toPersistedOperation(operation) : null
  }

  public async loadByOwnerAndIdempotencyKey(
    ownerId: string,
    idempotencyKey: string,
  ): Promise<PersistedCapsuleOperation | null> {
    const db = this.persistence.db
    const persistence = this.persistence.tables.capsuleOperations
    const [operation] = await db
      .select()
      .from(persistence)
      .where(and(eq(persistence.ownerId, ownerId), eq(persistence.idempotencyKey, idempotencyKey)))
      .limit(1)
    return operation ? this.toPersistedOperation(operation) : null
  }

  public async listNonterminal(): Promise<PersistedCapsuleOperation[]> {
    const db = this.persistence.db
    const persistence = this.persistence.tables.capsuleOperations
    const operations = await db
      .select()
      .from(persistence)
      .where(inArray(persistence.status, CapsuleOperationNonterminalStatusValues))
      .orderBy(asc(persistence.acceptedAt), asc(persistence.id))
    return operations.map(operation => this.toPersistedOperation(operation))
  }

  public async listWaiting(builderOperationId: string): Promise<WaitingCapsuleOperation[]> {
    const { capsuleOperations, capsuleSeedBindings, seedBuilds } = this.persistence.tables
    return await this.persistence.db
      .select({
        ownerId: capsuleOperations.ownerId,
        capsuleId: capsuleOperations.capsuleId,
        operationId: capsuleOperations.id,
      })
      .from(seedBuilds)
      .innerJoin(capsuleSeedBindings, eq(capsuleSeedBindings.buildId, seedBuilds.id))
      .innerJoin(capsuleOperations, eq(capsuleOperations.id, capsuleSeedBindings.operationId))
      .where(
        and(
          eq(seedBuilds.builderOperationId, builderOperationId),
          eq(capsuleSeedBindings.role, 'waiter'),
          inArray(capsuleOperations.status, CapsuleOperationNonterminalStatusValues),
        ),
      )
  }

  private toPersistedOperation(
    operation: CapsuleTables['capsuleOperations']['$inferSelect'],
  ): PersistedCapsuleOperation {
    return {
      id: operation.id,
      ownerId: operation.ownerId,
      actor: CapsuleActorReferenceSchema.parse({
        type: operation.actorType,
        id: operation.actorId,
      }),
      capsuleId: operation.capsuleId,
      type: operation.type,
      status: operation.status,
      idempotencyKey: operation.idempotencyKey,
      requestHash: operation.requestHash,
      destroyForce: operation.destroyForce,
      destroyForceReason: operation.destroyForceReason,
      destroyForceAcknowledged: operation.destroyForceAcknowledged,
      acceptedAt: operation.acceptedAt,
      executionStartedAt: operation.executionStartedAt,
      providerMutationStartedAt: operation.providerMutationStartedAt,
      completedAt: operation.completedAt,
      failedAt: operation.failedAt,
      failureCode: operation.failureCode,
      failureDetails: operation.failureDetails,
      createdAt: operation.createdAt,
      updatedAt: operation.updatedAt,
    }
  }
}
