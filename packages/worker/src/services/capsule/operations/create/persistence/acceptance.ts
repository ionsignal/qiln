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
import { assertVolumeNames } from '../../../resource/identity'
import { assertOperationReplayIdentity } from '../../shared'
import { toCreateAcceptanceResult } from './result'
import type { StorageAdmission } from '../../../placement'
import type { CapsuleCreateEvidence } from './evidence'
import type { CapsuleOperationReader } from '../../shared'
import type {
  CapsuleCreateAcceptanceInput,
  CapsuleCreateAcceptanceResult,
  CapsuleForkAcceptanceInput,
} from '../types'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'

type AdmissionIdentity = Pick<
  CapsuleCreateAcceptanceInput,
  'ownerId' | 'actor' | 'name' | 'idempotencyKey' | 'requestHash' | 'placementPin'
>

/**
 * The immutable create input of the new capsule. A recipe create additionally
 * binds to one seed build, and a fork to the snapshot it originates from.
 */
type ResolvedCapsuleInput = Pick<
  CapsuleCreateAcceptanceInput,
  'cpu' | 'memory' | 'blueprintPin' | 'rootfsImagePin' | 'volumeSources'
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
    private readonly evidence: CapsuleCreateEvidence<TDatabase, TTables>,
    private readonly storage: StorageAdmission<TDatabase>,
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
   * The capsule, operation, provenance, seed reservation and storage admission
   * commit together. A rejected admission rolls back the complete reservation.
   *
   * Capacity is observed before opening the transaction. The pool-scoped
   * admission lock is acquired only after the create path has been resolved,
   * so consumers never reserve another builder's publication footprint.
   */
  private async admit(
    identity: AdmissionIdentity,
    resolve: (tx: CapsuleTransaction<TDatabase>) => Promise<ResolvedCapsuleInput>,
  ): Promise<CapsuleCreateAcceptanceResult> {
    const { ownerId, actor, name, idempotencyKey, requestHash, placementPin } = identity
    const replay = await this.findReplay(ownerId, actor, idempotencyKey, requestHash)
    if (replay) {
      return replay
    }
    const capacity = await this.storage.observe(placementPin.pool)
    const { capsules, capsuleOperations, capsuleForks } = this.persistence.tables
    try {
      return await this.persistence.db.transaction(
        async tx => {
          const { cpu, memory, blueprintPin, rootfsImagePin, volumeSources, originSnapshotId, recipe } =
            await resolve(tx)
          const [capsule] = await tx
            .insert(capsules)
            .values({
              ownerId,
              name,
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
          assertVolumeNames(capsule.id, blueprintPin.blueprint)
          const [operation] = await tx
            .insert(capsuleOperations)
            .values({
              ownerId,
              actorType: actor.type,
              actorId: actor.id,
              capsuleId: capsule.id,
              type: CapsuleOperationType.CREATE,
              status: CapsuleOperationStatus.ACCEPTED,
              idempotencyKey,
              requestHash,
            })
            .returning()
          if (!operation) {
            throw new IncusError('Failed to accept the durable capsule create operation.', 'API_ERROR')
          }
          if (originSnapshotId !== undefined) {
            await tx.insert(capsuleForks).values({ capsuleId: capsule.id, originSnapshotId })
          } else if (recipe) {
            await this.evidence.seeds.bind(tx, operation.id, capsule, recipe)
          }
          await this.evidence.read(tx, operation, capsule, 'accepted')
          await this.storage.admit(tx, capsule.id, capacity)
          return toCreateAcceptanceResult(operation, capsule, true)
        },
        { isolationLevel: 'read committed' },
      )
    } catch (error: unknown) {
      if (!isUniqueConstraintViolation(error)) {
        throw error
      }
      // A concurrent request may have committed the same idempotency key after
      // the preflight lookup. Reloading is the race-safe half of the protocol.
      const racedReplay = await this.findReplay(ownerId, actor, idempotencyKey, requestHash)
      if (racedReplay) {
        return racedReplay
      }
      if (isUniqueConstraintViolation(error, 'capsules_owner_name_unique_idx')) {
        throw new IncusError(
          `Capsule name '${name}' conflicts with existing durable state.`,
          'CONFLICT',
          { ownerId, name },
          'CAPSULE_NAME_TAKEN',
        )
      }
      throw new IncusError('Capsule creation conflicts with another durable reservation.', 'CONFLICT')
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
      volumeSources: input.volumeSources,
      originSnapshotId: snapshot.id,
    }
  }
}
