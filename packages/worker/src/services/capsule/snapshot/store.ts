import { and, asc, eq, isNull } from 'drizzle-orm'
import {
  CapsuleOperationStatus,
  CapsuleOperationType,
  CapsuleSnapshotResourceReferenceSchema,
  isManagedVolume,
  isVersionedVolume,
  type CapsulePersistence,
  type CapsuleTables,
} from '@qiln/core/server'
import { IncusError } from '../../../errors'
import { readPins, readPlacement } from '../pins'
import { volumeResourceKey } from '../resource/identity'
import { parseVolumeResourceMetadata } from '../resource/metadata'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type { CapsuleSnapshotRecord } from './types'

type Tables = CapsuleTables

interface SnapshotGraphRow {
  snapshot: Tables['capsuleSnapshots']['$inferSelect']
  operation: Tables['capsuleOperations']['$inferSelect']
  reference: Tables['capsuleSnapshotResourceReferences']['$inferSelect'] | null
  resource: Tables['capsuleSnapshotCreateResources']['$inferSelect'] | null
  source: Tables['capsuleResources']['$inferSelect'] | null
}

const IDENTITY_KEYS = [
  'blueprintVolumeName',
  'provider',
  'kind',
  'project',
  'pool',
  'sourceVolume',
  'snapshotName',
] as const

function conflict(snapshotId: string, message: string): never {
  throw new IncusError(message, 'CONFLICT', {
    snapshotId,
  })
}

/**
 * Reads complete committed restoration graphs of usable snapshots.
 *
 * Left joins preserve incomplete references so contradictory history fails
 * validation instead of disappearing from a successful read.
 */
export class CapsuleSnapshotStore<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(private readonly persistence: CapsulePersistence<TDatabase, TTables>) {}

  /**
   * Resolves one usable snapshot of an owned capsule through the same validated
   * graph as history reads. Missing, retired, and foreign snapshots are
   * indistinguishable.
   */
  public async find(ownerId: string, snapshotId: string): Promise<CapsuleSnapshotRecord> {
    const { capsules, capsuleSnapshots } = this.persistence.tables
    const [row] = await this.persistence.db
      .select({ capsuleId: capsuleSnapshots.capsuleId })
      .from(capsuleSnapshots)
      .innerJoin(capsules, eq(capsules.id, capsuleSnapshots.capsuleId))
      .where(and(eq(capsuleSnapshots.id, snapshotId), eq(capsules.ownerId, ownerId)))
      .limit(1)
    const snapshot = row && (await this.list(ownerId, row.capsuleId)).find(candidate => candidate.id === snapshotId)
    if (!snapshot) {
      throw new IncusError('Snapshot not found or access denied.', 'NOT_FOUND', {
        snapshotId,
      })
    }
    return snapshot
  }

  public async list(ownerId: string, capsuleId: string): Promise<CapsuleSnapshotRecord[]> {
    const t = this.persistence.tables
    return await this.persistence.db.transaction(
      async tx => {
        const [capsule] = await tx
          .select()
          .from(t.capsules)
          .where(and(eq(t.capsules.id, capsuleId), eq(t.capsules.ownerId, ownerId)))
          .limit(1)
        if (!capsule) {
          throw new IncusError('Capsule not found or access denied.', 'NOT_FOUND', {
            capsuleId,
          })
        }
        const rows: SnapshotGraphRow[] = await tx
          .select({
            snapshot: t.capsuleSnapshots,
            operation: t.capsuleOperations,
            reference: t.capsuleSnapshotResourceReferences,
            resource: t.capsuleSnapshotCreateResources,
            source: t.capsuleResources,
          })
          .from(t.capsuleSnapshots)
          .innerJoin(t.capsuleOperations, eq(t.capsuleOperations.id, t.capsuleSnapshots.createdByOperationId))
          .leftJoin(
            t.capsuleSnapshotResourceReferences,
            eq(t.capsuleSnapshotResourceReferences.snapshotId, t.capsuleSnapshots.id),
          )
          .leftJoin(
            t.capsuleSnapshotCreateResources,
            eq(t.capsuleSnapshotCreateResources.id, t.capsuleSnapshotResourceReferences.createResourceId),
          )
          .leftJoin(
            t.capsuleResources,
            eq(t.capsuleResources.id, t.capsuleSnapshotResourceReferences.sourceResourceId),
          )
          .where(and(eq(t.capsuleSnapshots.capsuleId, capsule.id), isNull(t.capsuleSnapshots.retiredAt)))
          .orderBy(
            asc(t.capsuleSnapshots.createdAt),
            asc(t.capsuleSnapshots.id),
            asc(t.capsuleSnapshotResourceReferences.blueprintVolumeName),
          )
        const grouped = Map.groupBy(rows, row => row.snapshot.id)
        return [...grouped.values()].map(group => this.validate(capsule, group))
      },
      {
        isolationLevel: 'repeatable read',
        accessMode: 'read only',
      },
    )
  }

  private validate(capsule: Tables['capsules']['$inferSelect'], rows: readonly SnapshotGraphRow[]): CapsuleSnapshotRecord {
    const { snapshot, operation } = rows[0]
    if (
      operation.ownerId !== capsule.ownerId ||
      operation.capsuleId !== capsule.id ||
      operation.type !== CapsuleOperationType.SNAPSHOT_CREATE ||
      operation.status !== CapsuleOperationStatus.COMPLETED ||
      operation.executionStartedAt === null ||
      operation.completedAt === null ||
      operation.failedAt !== null ||
      operation.failureCode !== null ||
      operation.failureMessage !== null ||
      operation.failureDetails !== null
    ) {
      conflict(snapshot.id, 'Snapshot does not resolve a completed, owned Create Snapshot operation.')
    }
    const blueprint = readPins(capsule).blueprint.blueprint
    const { pool } = readPlacement(capsule)
    const versionedVolumes = blueprint.provisioning.volumes.filter(isManagedVolume).filter(isVersionedVolume)
    if ((versionedVolumes.length > 0) !== (operation.providerMutationStartedAt !== null)) {
      conflict(snapshot.id, 'Snapshot provider intent does not agree with its versioned-volume coverage.')
    }
    const seen = new Set<string>()
    const resources = rows.flatMap(({ reference, resource, source }) => {
      if (reference === null) {
        return []
      }
      const volume = versionedVolumes.find(candidate => candidate.name === reference.blueprintVolumeName)
      if (!resource || !source || !volume || seen.has(volume.name)) {
        conflict(snapshot.id, 'Snapshot contains an incomplete, duplicate, or non-versioned provider reference.')
      }
      seen.add(volume.name)
      if (
        resource.id !== reference.createResourceId ||
        resource.operationId !== operation.id ||
        resource.sourceResourceId !== source.id ||
        reference.sourceResourceId !== source.id ||
        IDENTITY_KEYS.some(key => resource[key] !== reference[key]) ||
        resource.status !== 'created' ||
        resource.failureCode !== null ||
        resource.failureMessage !== null ||
        resource.failureDetails !== null ||
        source.capsuleId !== capsule.id ||
        source.provider !== 'incus' ||
        source.resourceType !== 'zfs_volume' ||
        source.cleanupPolicy !== 'delete_with_capsule' ||
        source.blueprintVolumeName !== volume.name
      ) {
        conflict(snapshot.id, 'Snapshot provider reference does not match its successful creation evidence.')
      }
      const metadata = parseVolumeResourceMetadata(source.metadata)
      if (
        metadata.namespace !== `user-${capsule.ownerId}` ||
        metadata.namespace !== reference.project ||
        metadata.pool !== pool ||
        metadata.pool !== reference.pool ||
        metadata.volumeName !== reference.sourceVolume ||
        metadata.mountPath !== volume.mount_path ||
        metadata.versioned !== true ||
        source.resourceKey !== volumeResourceKey(metadata.namespace, metadata.pool, metadata.volumeName)
      ) {
        conflict(snapshot.id, 'Snapshot provider reference does not match its versioned-volume boundary.')
      }
      return [
        CapsuleSnapshotResourceReferenceSchema.parse({
          provider: reference.provider,
          kind: reference.kind,
          blueprintVolumeName: reference.blueprintVolumeName,
          sourceResourceId: reference.sourceResourceId,
          createResourceId: reference.createResourceId,
          project: reference.project,
          pool: reference.pool,
          sourceVolume: reference.sourceVolume,
          snapshotName: reference.snapshotName,
        }),
      ]
    })
    if (resources.length !== versionedVolumes.length) {
      conflict(snapshot.id, 'Snapshot must retain exactly one reference for every versioned volume.')
    }
    return {
      ...snapshot,
      blueprint,
      resources,
    }
  }
}
