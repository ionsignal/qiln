import { and, eq, isNull } from 'drizzle-orm'
import {
  CapsuleOperationStatus,
  CapsuleOperationType,
  type CapsuleActorReference,
  type CapsuleOperationRequestHash,
  type CapsulePersistence,
  type CapsuleTables,
  type CapsuleTransaction,
  type SeedRecipeBundle,
} from '@qiln/core/server'
import { IncusError, isUniqueConstraintViolation } from '../../../../../errors'
import { lockCapsule, lockOperation } from '../../../locks'
import { assertOperationReplayIdentity } from '../../shared'
import { toCreateAcceptanceResult } from './result'
import type { CapsuleOperationReader } from '../../shared'
import type {
  CapsuleCreateAcceptanceInput,
  CapsuleCreateAcceptanceResult,
  CapsuleForkAcceptanceInput,
} from '../types'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'

type AdmissionIdentity = Pick<
  CapsuleCreateAcceptanceInput,
  'ownerId' | 'actor' | 'name' | 'idempotencyKey' | 'requestHash'
>

/**
 * The immutable create input of the new capsule. A recipe create additionally
 * records its accepted recipe, and a fork the snapshot it originates from.
 */
type ResolvedCapsuleInput = Pick<
  CapsuleCreateAcceptanceInput,
  'cpu' | 'memory' | 'blueprintPin' | 'rootfsImagePin' | 'placementPin' | 'volumeSources'
> & {
  originSnapshotId?: string
  recipe?: SeedRecipeBundle | null
}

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

  public accept(input: CapsuleCreateAcceptanceInput): Promise<CapsuleCreateAcceptanceResult> {
    return this.admit(input, async () => input)
  }

  /**
   * Accepts a create whose inputs are inherited from the source capsule of a
   * committed snapshot.
   */
  public acceptFork(input: CapsuleForkAcceptanceInput): Promise<CapsuleCreateAcceptanceResult> {
    return this.admit(input, tx => this.lockForkSource(tx, input))
  }

  /**
   * The capsule row carries the immutable create input, so identity, pins, the
   * accepted recipe, and the accepted operation commit together before any
   * provider work.
   */
  private async admit(
    identity: AdmissionIdentity,
    resolve: (tx: CapsuleTransaction<TDatabase>) => Promise<ResolvedCapsuleInput>,
  ): Promise<CapsuleCreateAcceptanceResult> {
    const replay = await this.findReplay(identity.ownerId, identity.actor, identity.idempotencyKey, identity.requestHash)
    if (replay) {
      return replay
    }
    const { capsules, capsuleOperations, capsuleForks, capsuleRecipeInstalls } = this.persistence.tables
    try {
      return await this.persistence.db.transaction(async tx => {
        const { cpu, memory, blueprintPin, rootfsImagePin, placementPin, volumeSources, originSnapshotId, recipe } =
          await resolve(tx)
        const [capsule] = await tx
          .insert(capsules)
          .values({
            ownerId: identity.ownerId,
            name: identity.name,
            lifecycleStatus: 'provisioning',
            cpu,
            memory,
            blueprintPin,
            rootfsImagePin,
            placementPin,
            volumeSources,
          })
          .returning()
        if (!capsule) {
          throw new IncusError('Failed to create the durable capsule.', 'API_ERROR')
        }
        const [operation] = await tx
          .insert(capsuleOperations)
          .values({
            ownerId: identity.ownerId,
            actorType: identity.actor.type,
            actorId: identity.actor.id,
            capsuleId: capsule.id,
            type: CapsuleOperationType.CREATE,
            status: CapsuleOperationStatus.ACCEPTED,
            idempotencyKey: identity.idempotencyKey,
            requestHash: identity.requestHash,
          })
          .returning()
        if (!operation) {
          throw new IncusError('Failed to accept the durable capsule create operation.', 'API_ERROR')
        }
        if (originSnapshotId !== undefined) {
          await tx.insert(capsuleForks).values({ capsuleId: capsule.id, originSnapshotId })
        }
        if (recipe) {
          await tx
            .insert(capsuleRecipeInstalls)
            .values({ operationId: operation.id, digest: recipe.digest, files: recipe.files })
        }
        return toCreateAcceptanceResult(operation, capsule, true)
      })
    } catch (error: unknown) {
      if (!isUniqueConstraintViolation(error)) {
        throw error
      }
      // A concurrent request may have committed the same idempotency key after
      // the preflight lookup. Reloading is the race-safe half of the protocol.
      const racedReplay = await this.findReplay(
        identity.ownerId,
        identity.actor,
        identity.idempotencyKey,
        identity.requestHash,
      )
      if (racedReplay) {
        return racedReplay
      }
      throw new IncusError(`Capsule name '${identity.name}' conflicts with existing durable state.`, 'CONFLICT', {
        ownerId: identity.ownerId,
        name: identity.name,
      })
    }
  }

  /**
   * Destroy accepts under the same capsule lock and retires snapshots after it,
   * so a fork cannot originate from a capsule that is being destroyed.
   */
  private async lockForkSource(
    tx: CapsuleTransaction<TDatabase>,
    input: CapsuleForkAcceptanceInput,
  ): Promise<ResolvedCapsuleInput> {
    const { capsuleSnapshots } = this.persistence.tables
    const source = await lockCapsule<TDatabase>(tx, this.persistence.tables, input.ownerId, input.sourceCapsuleId)
    const [snapshot] = await tx
      .select({ id: capsuleSnapshots.id })
      .from(capsuleSnapshots)
      .where(
        and(
          eq(capsuleSnapshots.id, input.snapshotId),
          eq(capsuleSnapshots.capsuleId, source.id),
          isNull(capsuleSnapshots.retiredAt),
        ),
      )
      .limit(1)
    if (!snapshot || source.lifecycleStatus !== 'active') {
      throw new IncusError('Fork source snapshot is no longer available.', 'CONFLICT', {
        snapshotId: input.snapshotId,
      })
    }
    return {
      cpu: source.cpu,
      memory: source.memory,
      blueprintPin: source.blueprintPin,
      rootfsImagePin: source.rootfsImagePin,
      placementPin: input.placementPin,
      volumeSources: input.volumeSources,
      originSnapshotId: snapshot.id,
    }
  }
}
