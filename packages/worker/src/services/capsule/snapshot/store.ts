import { and, asc, eq, isNull } from 'drizzle-orm'
import {
  CapsuleOperationStatus,
  CapsuleOperationType,
  CapsuleSnapshotResourceReferenceSchema,
  isManagedVolume,
  isVersionedVolume,
  type CapsulePersistence,
  type CapsuleTables,
  type CapsuleTransaction,
} from '@qiln/core/server'
import { IncusError } from '../../../errors'
import { readPins, readPlacement } from '../pins'
import { capsuleVolumeName, volumeResourceKey } from '../resource/identity'
import { parseVolumeResourceMetadata } from '../resource/metadata'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type { CapsuleSnapshotRecord } from './types'

type CapsuleRow = CapsuleTables['capsules']['$inferSelect']

interface SnapshotGraphRow {
  snapshot: CapsuleTables['capsuleSnapshots']['$inferSelect']
  operation: CapsuleTables['capsuleOperations']['$inferSelect']
  reference: CapsuleTables['capsuleSnapshotResourceReferences']['$inferSelect'] | null
  resource: CapsuleTables['capsuleSnapshotCreateResources']['$inferSelect'] | null
  source: CapsuleTables['capsuleResources']['$inferSelect'] | null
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

function unavailable(snapshotId: string): never {
  throw new IncusError('Snapshot not found or access denied.', 'NOT_FOUND', { snapshotId })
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

  public async find(ownerId: string, snapshotId: string): Promise<CapsuleSnapshotRecord> {
    return await this.persistence.db.transaction(tx => this.findInTransaction(tx, ownerId, snapshotId), {
      isolationLevel: 'repeatable read',
      accessMode: 'read only',
    })
  }

  /**
   * Fork acceptance already holds the source capsule lock. Later checks hold
   * the child lock instead: never acquire the parent lock from the child.
   * Live fork lineage prevents source retirement after acceptance.
   */
  public async findInTransaction(
    tx: CapsuleTransaction<TDatabase>,
    ownerId: string,
    snapshotId: string,
  ): Promise<CapsuleSnapshotRecord> {
    const { capsules, capsuleSnapshots } = this.persistence.tables
    const [row] = await tx
      .select({ capsule: capsules })
      .from(capsuleSnapshots)
      .innerJoin(capsules, eq(capsules.id, capsuleSnapshots.capsuleId))
      .where(
        and(
          eq(capsuleSnapshots.id, snapshotId),
          isNull(capsuleSnapshots.retiredAt),
          eq(capsules.ownerId, ownerId),
          eq(capsules.lifecycleStatus, 'active'),
          isNull(capsules.destroyedAt),
        ),
      )
      .limit(1)
    if (!row) {
      unavailable(snapshotId)
    }
    const [snapshot] = await this.read(tx, row.capsule, snapshotId)
    if (!snapshot) {
      unavailable(snapshotId)
    }
    return snapshot
  }

  public async list(ownerId: string, capsuleId: string): Promise<CapsuleSnapshotRecord[]> {
    const { capsules } = this.persistence.tables
    return await this.persistence.db.transaction(
      async tx => {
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
        return await this.read(tx, capsule)
      },
      {
        isolationLevel: 'repeatable read',
        accessMode: 'read only',
      },
    )
  }

  private async read(
    tx: CapsuleTransaction<TDatabase>,
    capsule: CapsuleRow,
    snapshotId?: string,
  ): Promise<CapsuleSnapshotRecord[]> {
    const t = this.persistence.tables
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
      .where(
        and(
          eq(t.capsuleSnapshots.capsuleId, capsule.id),
          isNull(t.capsuleSnapshots.retiredAt),
          snapshotId === undefined ? undefined : eq(t.capsuleSnapshots.id, snapshotId),
        ),
      )
      .orderBy(
        asc(t.capsuleSnapshots.createdAt),
        asc(t.capsuleSnapshots.id),
        asc(t.capsuleSnapshotResourceReferences.blueprintVolumeName),
      )
    const grouped = Map.groupBy(rows, row => row.snapshot.id)
    return [...grouped.values()].map(group => this.validate(capsule, group))
  }

  private validate(capsule: CapsuleRow, rows: readonly SnapshotGraphRow[]): CapsuleSnapshotRecord {
    const { snapshot, operation } = rows[0]
    if (
      snapshot.capsuleId !== capsule.id ||
      snapshot.createdByOperationId !== operation.id ||
      snapshot.retiredAt !== null ||
      snapshot.retiredByOperationId !== null ||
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
    const { blueprint: blueprintPin, rootfsImagePin } = readPins(capsule)
    const { pool } = readPlacement(capsule)
    const versionedVolumes = blueprintPin.blueprint.provisioning.volumes.filter(isManagedVolume).filter(isVersionedVolume)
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
        reference.snapshotId !== snapshot.id ||
        resource.id !== reference.createResourceId ||
        resource.operationId !== operation.id ||
        resource.sourceResourceId !== source.id ||
        reference.sourceResourceId !== source.id ||
        IDENTITY_KEYS.some(key => resource[key] !== reference[key]) ||
        resource.status !== 'created' ||
        resource.failureCode !== null ||
        resource.failureMessage !== null ||
        resource.failureDetails !== null ||
        source.ownerId !== capsule.ownerId ||
        source.capsuleId !== capsule.id ||
        source.provider !== 'incus' ||
        source.resourceType !== 'zfs_volume' ||
        source.cleanupPolicy !== 'delete_with_capsule' ||
        source.status !== 'created' ||
        source.failureCode !== null ||
        source.failureMessage !== null ||
        source.failureDetails !== null ||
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
        metadata.volumeName !== capsuleVolumeName(capsule.id, volume.name) ||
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
      blueprintPin,
      rootfsImagePin,
      cpu: capsule.cpu,
      memory: capsule.memory,
      resources,
    }
  }
}
