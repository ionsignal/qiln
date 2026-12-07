import { and, asc, eq } from 'drizzle-orm'
import type { CapsuleOperationTypeValue, CapsuleTables, CapsuleTransaction } from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { IncusError } from '../../errors'

/**
 * Every capsule transaction locks in this order: capsule → operation →
 * capsule-owned evidence (resources). Existing-operation transactions discover
 * the parent with an unlocked identity read, lock the capsule, then revalidate
 * the operation identity under its own row lock.
 */
export async function lockCapsule<TDatabase extends PostgresJsDatabase>(
  tx: CapsuleTransaction<TDatabase>,
  tables: CapsuleTables,
  ownerId: string,
  capsuleId: string,
) {
  const capsules = tables.capsules
  const [capsule] = await tx
    .select()
    .from(capsules)
    .where(and(eq(capsules.id, capsuleId), eq(capsules.ownerId, ownerId)))
    .for('update')
    .limit(1)
  if (!capsule) {
    throw new IncusError('Capsule not found or access denied.', 'NOT_FOUND', { capsuleId })
  }
  return capsule
}

export async function lockOperation<TDatabase extends PostgresJsDatabase>(
  tx: CapsuleTransaction<TDatabase>,
  tables: CapsuleTables,
  operationId: string,
  type: CapsuleOperationTypeValue,
) {
  const operations = tables.capsuleOperations
  const [identity] = await tx
    .select({
      ownerId: operations.ownerId,
      capsuleId: operations.capsuleId,
      type: operations.type,
    })
    .from(operations)
    .where(eq(operations.id, operationId))
    .limit(1)
  if (!identity || identity.type !== type) {
    throw new IncusError(`Capsule ${type} operation was not found.`, 'NOT_FOUND', { operationId })
  }
  const capsule = await lockCapsule<TDatabase>(tx, tables, identity.ownerId, identity.capsuleId)
  const [operation] = await tx
    .select()
    .from(operations)
    .where(
      and(
        eq(operations.id, operationId),
        eq(operations.type, type),
        eq(operations.ownerId, identity.ownerId),
        eq(operations.capsuleId, identity.capsuleId),
      ),
    )
    .for('update')
    .limit(1)
  if (!operation) {
    throw new IncusError('Operation identity changed while acquiring its parent lock.', 'CONFLICT', { operationId })
  }
  return { operation, capsule }
}

export async function lockResources<TDatabase extends PostgresJsDatabase>(
  tx: CapsuleTransaction<TDatabase>,
  tables: CapsuleTables,
  capsuleId: string,
) {
  const resources = tables.capsuleResources
  return await tx
    .select()
    .from(resources)
    .where(eq(resources.capsuleId, capsuleId))
    .orderBy(asc(resources.provider), asc(resources.resourceKey), asc(resources.id))
    .for('update')
}
