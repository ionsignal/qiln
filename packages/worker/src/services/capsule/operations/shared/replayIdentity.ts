import { and, eq } from 'drizzle-orm'
import type {
  CapsuleActorReference,
  CapsuleOperationRequestHash,
  CapsuleOperationTypeValue,
  CapsuleTables,
  CapsuleTransaction,
} from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { IncusError } from '../../../../errors'

export interface PersistedOperationReplayIdentity {
  id: string
  type: CapsuleOperationTypeValue
  requestHash: string
  actor: CapsuleActorReference
}

export interface ExpectedOperationReplayIdentity {
  operationType: CapsuleOperationTypeValue
  requestHash: CapsuleOperationRequestHash
  requestDescription: string
  actor: CapsuleActorReference
}

export interface OperationReplayRequest extends ExpectedOperationReplayIdentity {
  ownerId: string
  capsuleId: string
  idempotencyKey: string
}

/**
 * Verifies the mechanical identity of an idempotent operation replay.
 *
 * Actor provenance is checked independently from the request hash so replay
 * authorization does not depend solely on hash construction remaining correct.
 *
 * This helper does not decide when replay lookup occurs. Submission services
 * may perform an early lookup before consulting mutable inputs, while
 * repositories must still repeat the lookup for race-safe durable acceptance.
 */
export function assertOperationReplayIdentity(
  operation: PersistedOperationReplayIdentity,
  expected: ExpectedOperationReplayIdentity,
): void {
  if (operation.type !== expected.operationType) {
    throw new IncusError('Idempotency key was already used for another capsule operation type.', 'CONFLICT', {
      operationId: operation.id,
      existingOperationType: operation.type,
      requestedOperationType: expected.operationType,
    })
  }
  if (operation.actor.type !== expected.actor.type || operation.actor.id !== expected.actor.id) {
    throw new IncusError('Idempotency key was already used by another capsule operation actor.', 'CONFLICT', {
      operationId: operation.id,
      operationType: operation.type,
    })
  }
  if (operation.requestHash !== expected.requestHash) {
    throw new IncusError(
      `Idempotency key was already used with different ${expected.requestDescription} input.`,
      'CONFLICT',
      {
        operationId: operation.id,
        operationType: operation.type,
      },
    )
  }
}

/**
 * Finds the operation an owner's idempotency key already accepted and proves it
 * is the same request against the same capsule. Returns null when the key is
 * unused.
 */
export async function loadReplay<TDatabase extends PostgresJsDatabase>(
  tx: CapsuleTransaction<TDatabase>,
  tables: CapsuleTables,
  request: OperationReplayRequest,
) {
  const operations = tables.capsuleOperations
  const [operation] = await tx
    .select()
    .from(operations)
    .where(and(eq(operations.ownerId, request.ownerId), eq(operations.idempotencyKey, request.idempotencyKey)))
    .limit(1)
  if (!operation) {
    return null
  }
  assertOperationReplayIdentity(
    {
      id: operation.id,
      type: operation.type,
      requestHash: operation.requestHash,
      actor: { type: operation.actorType, id: operation.actorId },
    },
    request,
  )
  if (operation.capsuleId !== request.capsuleId) {
    throw new IncusError('Idempotency key was already used for another capsule.', 'CONFLICT', {
      operationId: operation.id,
    })
  }
  return operation
}
