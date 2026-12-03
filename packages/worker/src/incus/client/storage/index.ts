import { z } from 'zod'
import { IncusError } from '../../../errors'
import {
  IncusVolumeCreatePayloadSchema,
  IncusVolumeClonePayloadSchema,
  IncusCustomVolumeSchema,
  type IncusVolumeCreatePayload,
  type IncusVolumeClonePayload,
  type IncusCustomVolume,
} from '../schemas/storage'
import { IncusStorageFilesClient } from './files'
import { volumeIdentity } from './identity'
import { IncusStorageSnapshotsClient } from './snapshots'
import type { IIncusTransport } from '../types'

/**
 * Interfaces with the Incus Storage API to handle ZFS volume orchestration.
 *
 * Snapshot capture and deletion must use exact persisted snapshot identities.
 * No path performs provider discovery.
 */
export class IncusStorageClient {
  public readonly files: IncusStorageFilesClient
  public readonly snapshots: IncusStorageSnapshotsClient

  constructor(private readonly transport: IIncusTransport) {
    this.files = new IncusStorageFilesClient(this.transport)
    this.snapshots = new IncusStorageSnapshotsClient(this.transport)
  }

  public async create(pool: string, name: string, config?: Record<string, string>): Promise<void> {
    const identity = volumeIdentity(pool, name)
    const rawPayload: IncusVolumeCreatePayload = {
      name: identity.volume,
      type: 'custom',
      content_type: 'filesystem',
      config,
    }
    const parsed = IncusVolumeCreatePayloadSchema.safeParse(rawPayload)
    if (!parsed.success) {
      throw new IncusError('Invalid Incus Volume Create Payload', 'VALIDATION_ERROR', z.treeifyError(parsed.error))
    }
    await this.transport.operation(`/storage-pools/${encodeURIComponent(identity.pool)}/volumes/custom`, 'POST', {
      body: parsed.data,
    })
  }

  public async clone(
    pool: string,
    volume: string,
    name: string,
    config?: Record<string, string>,
    sourceProject?: string,
    sourcePool?: string,
    volumeOnly?: boolean,
  ): Promise<void> {
    const target = volumeIdentity(pool, name)
    const source = volumeIdentity(sourcePool ?? target.pool, volume)
    this.warnCrossPool(source.pool, target.pool)
    const rawPayload: IncusVolumeClonePayload = {
      name: target.volume,
      type: 'custom',
      source: {
        name: source.volume,
        type: 'copy',
        project: sourceProject,
        pool: source.pool,
        volume_only: volumeOnly,
      },
      config,
    }
    const parsed = IncusVolumeClonePayloadSchema.safeParse(rawPayload)
    if (!parsed.success) {
      throw new IncusError('Invalid Incus Volume Clone Payload', 'VALIDATION_ERROR', z.treeifyError(parsed.error))
    }
    await this.transport.operation(`/storage-pools/${encodeURIComponent(target.pool)}/volumes/custom`, 'POST', {
      body: parsed.data,
    })
  }

  /**
   * Reads one exact custom-volume identity without listing or discovery.
   *
   * Destroy uses this read-only boundary to verify absence after deletion.
   */
  public async get(pool: string, name: string): Promise<IncusCustomVolume> {
    const identity = volumeIdentity(pool, name)
    const { data } = await this.transport.read(
      `/storage-pools/${encodeURIComponent(identity.pool)}/volumes/custom/${encodeURIComponent(identity.volume)}`,
      'GET',
    )
    const parsed = IncusCustomVolumeSchema.safeParse(data)
    if (!parsed.success || parsed.data.name !== identity.volume) {
      throw new IncusError('Incus returned invalid custom-volume identity metadata.', 'VALIDATION_ERROR', {
        pool: identity.pool,
        volume: identity.volume,
      })
    }
    return parsed.data
  }

  public async delete(pool: string, name: string): Promise<void> {
    const identity = volumeIdentity(pool, name)
    await this.transport.operation(
      `/storage-pools/${encodeURIComponent(identity.pool)}/volumes/custom/${encodeURIComponent(identity.volume)}`,
      'DELETE',
    )
  }

  private warnCrossPool(sourcePool: string, targetPool: string): void {
    if (sourcePool === targetPool) {
      return
    }
    console.warn(
      `[IncusStorageClient] WARNING: Cross-pool cloning detected from '${sourcePool}' to '${targetPool}'. ` +
        `This bypasses ZFS Copy-on-Write (CoW) and will trigger a heavy raw block copy (zfs send/recv) across physical drives.`,
    )
  }
}
