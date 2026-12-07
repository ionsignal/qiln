import {
  CapsuleOperationStatus,
  CapsuleOperationType,
  type CapsuleActorReference,
  type CapsuleOperationRequestHash,
  type CapsulePersistence,
  type CapsuleTables,
} from '@qiln/core/server'
import { IncusError, isUniqueConstraintViolation } from '../../../../../errors'
import { lockOperation } from '../../../locks'
import { assertOperationReplayIdentity } from '../../shared'
import { toCreateAcceptanceResult } from './result'
import type { CapsuleOperationReader } from '../../shared'
import type { CapsuleCreateAcceptanceInput, CapsuleCreateAcceptanceResult } from '../types'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'

/**
 * Owns actor-bound replay and atomic create acceptance.
 *
 * Replay is checked before mutable Blueprint or image resolution by submission
 * and repeated here before acceptance. The unique idempotency constraint closes
 * the remaining race between concurrent requests.
 */
export class CapsuleCreateAcceptance<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(
    private readonly persistence: CapsulePersistence<TDatabase, TTables>,
    private readonly reader: CapsuleOperationReader<TDatabase, TTables>,
  ) {}

  /**
   * Actor identity is checked independently from the request hash so another
   * principal cannot replay an owner's idempotency key. The locked reload keeps
   * the returned operation and capsule state consistent while an accepted
   * create is executing.
   */
  public async findReplay(
    ownerId: string,
    actor: CapsuleActorReference,
    idempotencyKey: string,
    requestHash: CapsuleOperationRequestHash,
  ): Promise<CapsuleCreateAcceptanceResult | null> {
    const existing = await this.reader.loadByOwnerAndIdempotencyKey(ownerId, idempotencyKey)
    if (!existing) {
      return null
    }
    assertOperationReplayIdentity(existing, {
      operationType: CapsuleOperationType.CREATE,
      actor,
      requestHash,
      requestDescription: 'capsule create',
    })
    return await this.persistence.db.transaction(async tx => {
      const { operation, capsule } = await lockOperation<TDatabase>(
        tx,
        this.persistence.tables,
        existing.id,
        CapsuleOperationType.CREATE,
      )
      return toCreateAcceptanceResult(operation, capsule, false)
    })
  }

  /**
   * The capsule row carries the immutable create input, so identity, pins, and
   * the accepted operation commit together before any provider work.
   */
  public async accept(input: CapsuleCreateAcceptanceInput): Promise<CapsuleCreateAcceptanceResult> {
    const replay = await this.findReplay(input.ownerId, input.actor, input.idempotencyKey, input.requestHash)
    if (replay) {
      return replay
    }
    const { capsules, capsuleOperations } = this.persistence.tables
    try {
      return await this.persistence.db.transaction(async tx => {
        const [capsule] = await tx
          .insert(capsules)
          .values({
            ownerId: input.ownerId,
            name: input.name,
            lifecycleStatus: 'provisioning',
            cpu: input.cpu,
            memory: input.memory,
            blueprintPin: input.blueprintPin,
            rootfsImagePin: input.rootfsImagePin,
          })
          .returning()
        if (!capsule) {
          throw new IncusError('Failed to create the durable capsule.', 'API_ERROR')
        }
        const [operation] = await tx
          .insert(capsuleOperations)
          .values({
            ownerId: input.ownerId,
            actorType: input.actor.type,
            actorId: input.actor.id,
            capsuleId: capsule.id,
            type: CapsuleOperationType.CREATE,
            status: CapsuleOperationStatus.ACCEPTED,
            idempotencyKey: input.idempotencyKey,
            requestHash: input.requestHash,
          })
          .returning()
        if (!operation) {
          throw new IncusError('Failed to accept the durable capsule create operation.', 'API_ERROR')
        }
        return toCreateAcceptanceResult(operation, capsule, true)
      })
    } catch (error: unknown) {
      if (!isUniqueConstraintViolation(error)) {
        throw error
      }
      // A concurrent request may have committed the same idempotency key after
      // the preflight lookup. Reloading is the race-safe half of the protocol.
      const racedReplay = await this.findReplay(input.ownerId, input.actor, input.idempotencyKey, input.requestHash)
      if (racedReplay) {
        return racedReplay
      }
      throw new IncusError(`Capsule name '${input.name}' conflicts with existing durable state.`, 'CONFLICT', {
        ownerId: input.ownerId,
        name: input.name,
      })
    }
  }
}
