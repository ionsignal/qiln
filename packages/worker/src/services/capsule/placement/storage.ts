import { and, eq, ne, notInArray, sql } from 'drizzle-orm'
import {
  CapsuleBlueprintVolumeDefinitionSchema,
  CapsulePlacementPinSchema,
  isManagedVolume,
  isNonterminalOperationStatus,
  type CapsuleOperationStatusValue,
  type CapsuleTables,
  type CapsuleTransaction,
  type SeedBuildStatus,
} from '@qiln/core/server'
import { IncusError } from '../../../errors'
import type { IncusResourcesClient } from '../../../incus/client/resources'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'

const VolumesSchema = CapsuleBlueprintVolumeDefinitionSchema.array()
const QuotaSchema = CapsulePlacementPinSchema.shape.volumeQuotaBytes

export interface StorageObservation {
  readonly pool: string
  readonly startedAt: Date
  readonly totalBytes: number
  readonly usedBytes: number
}

interface LedgerCapsule {
  id: string
  volumes: unknown
  quota: unknown
  createStatus: CapsuleOperationStatusValue
  completedAt: Date | null
}

interface LedgerBuild {
  quota: number
  status: SeedBuildStatus
  installedAt: Date | null
  publishedAt: Date | null
}

/**
 * Work is outstanding while unsettled. Work that settled after the capacity
 * observation began may still be missing from its live usage, so it also counts.
 */
function outstanding(unsettled: boolean, settledAt: Date | null, observedSince: Date): boolean {
  return unsettled || (settledAt !== null && settledAt >= observedSince)
}

/**
 * Sums the pool's durable quota commitments and its outstanding work.
 *
 * A settled `cleanup_required` capsule or build keeps its committed quota, but
 * is no longer outstanding work: it will never complete or publish.
 */
function tally(capsules: readonly LedgerCapsule[], builds: readonly LedgerBuild[], startedAt: Date) {
  let capsuleBytes = 0
  let seedBytes = 0
  let pendingBytes = 0
  let scratchBytes = 0
  for (const capsule of capsules) {
    const bytes = VolumesSchema.parse(capsule.volumes).filter(isManagedVolume).length * QuotaSchema.parse(capsule.quota)
    capsuleBytes += bytes
    if (outstanding(isNonterminalOperationStatus(capsule.createStatus), capsule.completedAt, startedAt)) {
      pendingBytes += bytes
    }
  }
  for (const build of builds) {
    const quota = QuotaSchema.parse(build.quota)
    seedBytes += quota
    if (outstanding(build.status === 'building' || build.status === 'publishing', build.publishedAt, startedAt)) {
      pendingBytes += quota
    }
    if (outstanding(build.status === 'building' && build.installedAt === null, build.installedAt, startedAt)) {
      scratchBytes += quota
    }
  }
  return { capsuleBytes, seedBytes, pendingBytes, scratchBytes }
}

/**
 * Pool-scoped storage admission for capsule creation and seed publication.
 *
 * Two independent limits apply:
 *
 * - All durable quota commitments must fit within the host's pool budget.
 * - Outstanding provisioning and publication work must fit within the live
 *   free space left after protecting the host reserve.
 *
 * Existing materialized storage is already reflected in live usage. Charging
 * its entire quota again against free space would double-count it.
 *
 * These checks do not reserve physical ZFS space. Provider usage can still
 * change independently of Qiln's admission ledger.
 */
export class StorageAdmission<TDatabase extends PostgresJsDatabase = PostgresJsDatabase> {
  constructor(
    private readonly tables: CapsuleTables,
    private readonly resources: IncusResourcesClient,
    private readonly reserveBytes: number,
  ) {}

  public async observe(pool: string): Promise<StorageObservation> {
    const startedAt = new Date()
    const { totalBytes, usedBytes } = await this.resources.capacity(pool)
    if (
      !Number.isSafeInteger(totalBytes) ||
      !Number.isSafeInteger(usedBytes) ||
      totalBytes <= 0 ||
      usedBytes < 0 ||
      usedBytes > totalBytes
    ) {
      throw new IncusError('The storage pool returned invalid capacity evidence.', 'VALIDATION_ERROR', {
        pool,
        totalBytes,
        usedBytes,
      })
    }
    const freeBytes = totalBytes - usedBytes
    if (freeBytes < this.reserveBytes) {
      throw new IncusError(
        'The storage pool has less free space than the host reserve.',
        'CONFLICT',
        { pool, freeBytes, reserveBytes: this.reserveBytes },
        'STORAGE_UNAVAILABLE',
      )
    }
    return { pool, startedAt, totalBytes, usedBytes }
  }

  public async admit(
    tx: CapsuleTransaction<TDatabase>,
    capsuleId: string,
    observation: StorageObservation,
  ): Promise<void> {
    const { pool, startedAt, totalBytes, usedBytes } = observation
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`qiln:storage:${pool}`}, 0))`)
    const { capsules, builds } = await this.ledger(tx, pool)
    if (!capsules.some(capsule => capsule.id === capsuleId)) {
      throw new IncusError('The new capsule is missing from its storage admission ledger.', 'CONFLICT', {
        capsuleId,
        pool,
      })
    }
    const { capsuleBytes, seedBytes, pendingBytes, scratchBytes } = tally(capsules, builds, startedAt)
    const budgetBytes = totalBytes - this.reserveBytes
    const availableBytes = budgetBytes - usedBytes
    const committedBytes = capsuleBytes + seedBytes + scratchBytes
    const requiredBytes = pendingBytes + scratchBytes
    if (committedBytes > budgetBytes || requiredBytes > availableBytes) {
      throw new IncusError(
        'The storage pool cannot admit another capsule of this Blueprint.',
        'CONFLICT',
        {
          pool,
          totalBytes,
          usedBytes,
          reserveBytes: this.reserveBytes,
          budgetBytes,
          availableBytes,
          capsuleBytes,
          seedBytes,
          scratchBytes,
          committedBytes,
          requiredBytes,
        },
        'STORAGE_UNAVAILABLE',
      )
    }
  }

  private async ledger(
    tx: CapsuleTransaction<TDatabase>,
    pool: string,
  ): Promise<{ capsules: LedgerCapsule[]; builds: LedgerBuild[] }> {
    const { capsules, capsuleOperations, seedBuilds } = this.tables
    const capsuleRows = await tx
      .select({
        id: capsules.id,
        volumes: sql<unknown>`${capsules.blueprintPin} #> '{blueprint,provisioning,volumes}'`,
        quota: sql<unknown>`${capsules.placementPin} -> 'volumeQuotaBytes'`,
        createStatus: capsuleOperations.status,
        completedAt: capsuleOperations.completedAt,
      })
      .from(capsules)
      .innerJoin(
        capsuleOperations,
        and(eq(capsuleOperations.capsuleId, capsules.id), eq(capsuleOperations.type, 'create')),
      )
      .where(
        and(
          sql`${capsules.placementPin} ->> 'pool' = ${pool}`,
          notInArray(capsules.lifecycleStatus, ['destroyed', 'creation_failed']),
        ),
      )
    const buildRows = await tx
      .select({
        quota: seedBuilds.volumeQuotaBytes,
        status: seedBuilds.status,
        installedAt: seedBuilds.installedAt,
        publishedAt: seedBuilds.publishedAt,
      })
      .from(seedBuilds)
      .where(and(eq(seedBuilds.pool, pool), ne(seedBuilds.status, 'failed')))
    return { capsules: capsuleRows, builds: buildRows }
  }
}
