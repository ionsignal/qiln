import { z } from 'zod'
import { IncusError } from '../../../errors'
import {
  INCUS_NO_EXPIRY,
  IncusCustomVolumeSnapshotCreatePayloadSchema,
  IncusCustomVolumeSnapshotSchema,
  type IncusCustomVolumeSnapshot,
} from '../schemas/storage'
import { snapshotIdentity, type IncusStorageSnapshotIdentity } from './identity'
import type { IIncusTransport } from '../types'

const READ_TIMEOUT_MS = 15_000

/**
 * Narrow custom-volume snapshot client used by Snapshot Capture and shared
 * seed publication.
 *
 * Every operation requires a complete caller-supplied provider identity. This
 * client deliberately exposes no listing, discovery, adoption, or inferred
 * ownership behavior.
 */
export class IncusStorageSnapshotsClient {
  constructor(private readonly transport: IIncusTransport) {}

  /**
   * Reads one exact snapshot endpoint without listing or discovery.
   *
   * Callers may classify absence only from a validated Incus resource-not-found
   * response, never from a missing asynchronous-operation record.
   */
  public async get(pool: string, volume: string, snapshot: string): Promise<IncusCustomVolumeSnapshot> {
    const identity = snapshotIdentity(pool, volume, snapshot)
    const { data } = await this.transport.read(this.path(identity), 'GET', {
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    })
    const parsed = IncusCustomVolumeSnapshotSchema.safeParse(data)
    if (!parsed.success || parsed.data.name !== identity.snapshotName) {
      throw new IncusError('Incus returned invalid custom-volume snapshot identity metadata.', 'VALIDATION_ERROR', {
        pool: identity.pool,
        volume: identity.sourceVolume,
        snapshot: identity.snapshotName,
      })
    }
    return parsed.data
  }

  public async create(
    pool: string,
    volume: string,
    snapshot: string,
    retention: 'default' | 'permanent' = 'default',
  ): Promise<void> {
    const identity = snapshotIdentity(pool, volume, snapshot)
    const parsed = IncusCustomVolumeSnapshotCreatePayloadSchema.safeParse({
      name: identity.snapshotName,
      ...(retention === 'permanent' ? { expires_at: INCUS_NO_EXPIRY } : {}),
    })
    if (!parsed.success) {
      throw new IncusError(
        'Invalid Incus custom volume snapshot create payload.',
        'VALIDATION_ERROR',
        z.treeifyError(parsed.error),
      )
    }
    await this.transport.operation(this.collection(identity), 'POST', {
      body: parsed.data,
    })
  }

  public async delete(pool: string, volume: string, snapshot: string): Promise<void> {
    const identity = snapshotIdentity(pool, volume, snapshot)
    await this.transport.operation(this.path(identity), 'DELETE')
  }

  private collection(identity: IncusStorageSnapshotIdentity): string {
    return `/storage-pools/${encodeURIComponent(identity.pool)}/volumes/custom/${encodeURIComponent(identity.sourceVolume)}/snapshots`
  }

  private path(identity: IncusStorageSnapshotIdentity): string {
    return `${this.collection(identity)}/${encodeURIComponent(identity.snapshotName)}`
  }
}
