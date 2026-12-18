import { eq } from 'drizzle-orm'
import {
  digestCanonicalJsonValue,
  type CapsuleTables,
  type CapsuleTransaction,
} from '@qiln/core/server'
import { IncusError } from '../../../../../errors'
import { consumerSource, publishedSource, type SeedStore, type SeedUse } from '../../../../seed'
import { readPins, readPlacement, readVolumeSources } from '../../../pins'
import { assertSources, blueprintSources, effectiveSources, forkSources, requestHash } from '../input'
import type { CapsuleSnapshotStore } from '../../../snapshot/store'
import type { CapsuleCreateExecutionInput } from '../types'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'

type CapsuleRow = CapsuleTables['capsules']['$inferSelect']
type OperationRow = CapsuleTables['capsuleOperations']['$inferSelect']
type Phase = 'accepted' | 'resolved' | 'complete' | 'failure'

/**
 * Verifies the accepted path from the caller's transaction. A missing fork
 * row must not turn a fork into an ordinary create, even when the Blueprint
 * has no versioned volumes. The request hash binds that distinction.
 */
export class CapsuleCreateEvidence<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(
    private readonly tables: TTables,
    private readonly snapshots: CapsuleSnapshotStore<TDatabase, TTables>,
    public readonly seeds: SeedStore<TDatabase, TTables>,
  ) {}

  public async read(
    tx: CapsuleTransaction<TDatabase>,
    operation: OperationRow,
    capsule: CapsuleRow,
    phase: Phase,
  ): Promise<CapsuleCreateExecutionInput> {
    const { blueprint: blueprintPin, rootfsImagePin } = readPins(capsule)
    const placementPin = readPlacement(capsule)
    const volumeSources = readVolumeSources(capsule)
    const { capsuleForks } = this.tables
    const [fork] = await tx
      .select({ originSnapshotId: capsuleForks.originSnapshotId })
      .from(capsuleForks)
      .where(eq(capsuleForks.capsuleId, capsule.id))
      .limit(1)
    const identity = {
      actor: { type: operation.actorType, id: operation.actorId },
      name: capsule.name,
    }
    const hash = requestHash(
      fork
        ? { ...identity, snapshotId: fork.originSnapshotId }
        : {
            ...identity,
            blueprintName: blueprintPin.name,
            blueprintDigest: blueprintPin.digest,
            cpu: capsule.cpu,
            memory: capsule.memory,
          },
    )
    if (
      operation.type !== 'create' ||
      operation.capsuleId !== capsule.id ||
      operation.ownerId !== capsule.ownerId ||
      operation.requestHash !== hash
    ) {
      throw new IncusError('Durable creation evidence contradicts the accepted request.', 'CONFLICT', {
        operationId: operation.id,
        capsuleId: capsule.id,
      })
    }
    const input = {
      operationId: operation.id,
      capsuleId: capsule.id,
      ownerId: capsule.ownerId,
      name: capsule.name,
      blueprintPin,
      rootfsImagePin,
      placementPin,
      cpu: capsule.cpu,
      memory: capsule.memory,
    }
    if (fork) {
      const snapshot = await this.snapshots.findInTransaction(tx, capsule.ownerId, fork.originSnapshotId)
      if (
        snapshot.capsuleId === capsule.id ||
        snapshot.blueprintPin.digest !== blueprintPin.digest ||
        digestCanonicalJsonValue(snapshot.rootfsImagePin) !== digestCanonicalJsonValue(rootfsImagePin) ||
        snapshot.cpu !== capsule.cpu ||
        snapshot.memory !== capsule.memory
      ) {
        throw new IncusError('Fork does not match its committed source capsule.', 'CONFLICT', {
          operationId: operation.id,
          snapshotId: snapshot.id,
        })
      }
      assertSources(operation.id, placementPin.pool, volumeSources, forkSources(snapshot))
      return { ...input, volumeSources, seed: null }
    }
    assertSources(operation.id, placementPin.pool, volumeSources, blueprintSources(blueprintPin, placementPin.pool))
    const seed = await this.seeds.read(tx, operation.id, capsule)
    if (seed) {
      this.assertSeed(seed, phase, operation, capsule)
    }
    return {
      ...input,
      volumeSources: effectiveSources(volumeSources, seed),
      seed,
    }
  }

  private assertSeed(use: SeedUse, phase: Phase, operation: OperationRow, capsule: CapsuleRow): void {
    const { binding, build } = use
    const builder = binding.role === 'builder'
    const unresolved = !builder && binding.sourcePin === null
    if (
      unresolved &&
      (binding.role !== 'waiter' ||
        operation.providerMutationStartedAt !== null ||
        capsule.resourceInventoryDigest !== null)
    ) {
      throw new IncusError('Unresolved seed consumer contains provider execution evidence.', 'CONFLICT', {
        operationId: operation.id,
        buildId: build.id,
      })
    }
    if (phase === 'failure') {
      return
    }
    if (phase === 'complete') {
      publishedSource(build)
      if (!builder) {
        consumerSource(use)
      }
      if (binding.personalizationIntentAt === null || binding.personalizedAt === null) {
        throw new IncusError('Capsule creation lacks confirmed seed personalization.', 'CONFLICT', {
          operationId: operation.id,
          buildId: build.id,
        })
      }
      return
    }
    if (binding.personalizationIntentAt !== null || binding.personalizedAt !== null) {
      throw new IncusError('Pre-provider creation contains personalization evidence.', 'CONFLICT', {
        operationId: operation.id,
      })
    }
    if (builder) {
      if (build.status !== 'building' || build.installedAt !== null || build.copyIntentAt !== null) {
        throw new IncusError('A seed builder cannot resume previous installation or publication work.', 'CONFLICT', {
          operationId: operation.id,
          buildId: build.id,
        })
      }
      return
    }
    if (phase === 'resolved' || binding.role === 'hit' || binding.sourcePin !== null) {
      consumerSource(use)
    }
  }
}
