import { z } from 'zod'
import { IncusStorageFilesClient } from './files'
import { assertStorageIdentity, volumeIdentity } from './identity'
import { IncusStorageSnapshotsClient } from './snapshots'
import {
  IncusVolumeCreatePayloadSchema,
  IncusVolumeCopyPayloadSchema,
  IncusCustomVolumeSchema,
  type IncusCustomVolume,
} from '../schemas/storage'
import { IncusError } from '../../../errors'
import type { IIncusTransport } from '../types'
import type { CapsuleVolumeIdentity, CapsuleVolumeSourcePin } from '@qiln/core/server'

const READ_TIMEOUT_MS = 15_000
const COPY_TIMEOUT_MS = 15 * 60_000

export interface IncusVolumeCopySource extends CapsuleVolumeIdentity {
  snapshot?: string
}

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
    const parsed = IncusVolumeCreatePayloadSchema.safeParse({
      name: identity.volume,
      type: 'custom',
      content_type: 'filesystem',
      config,
    })
    if (!parsed.success) {
      throw new IncusError('Invalid Incus Volume Create Payload', 'VALIDATION_ERROR', z.treeifyError(parsed.error))
    }
    await this.transport.operation(this.collection(identity.pool), 'POST', {
      body: parsed.data,
    })
  }

  /**
   * Copies a stopped installation volume or an exact provider snapshot into
   * this client's project. Both endpoints must belong to the same host pool.
   *
   * An explicit destination configuration prevents blindly inheriting source
   * ownership markers or unrelated volume policy.
   */
  public async copy(
    pool: string,
    name: string,
    source: IncusVolumeCopySource,
    config: Record<string, string>,
  ): Promise<void> {
    const target = volumeIdentity(pool, name)
    const origin = volumeIdentity(source.pool, source.volume)
    assertStorageIdentity(source.project, 'source project')
    if (origin.pool !== target.pool) {
      throw new IncusError('Local volume copies require the same source and destination pool.', 'CONFLICT')
    }
    let sourceName = origin.volume
    if (source.snapshot !== undefined) {
      assertStorageIdentity(source.snapshot, 'source snapshot')
      sourceName = `${sourceName}/${source.snapshot}`
    }
    const parsed = IncusVolumeCopyPayloadSchema.safeParse({
      name: target.volume,
      type: 'custom',
      content_type: 'filesystem',
      source: {
        name: sourceName,
        type: 'copy',
        pool: origin.pool,
        project: source.project,
        volume_only: true,
      },
      config,
    })
    if (!parsed.success) {
      throw new IncusError('Invalid Incus Volume Copy Payload', 'VALIDATION_ERROR', z.treeifyError(parsed.error))
    }
    await this.transport.operation(this.collection(target.pool), 'POST', {
      body: parsed.data,
      timeoutMs: COPY_TIMEOUT_MS,
    })
  }

  public async clone(
    pool: string,
    name: string,
    source: CapsuleVolumeSourcePin,
    config: Record<string, string> = {},
  ): Promise<void> {
    await this.copy(pool, name, source, config)
  }

  /**
   * Reads one exact custom-volume identity without listing or discovery.
   *
   * Destroy uses this read-only boundary to verify absence after deletion.
   */
  public async get(pool: string, name: string): Promise<IncusCustomVolume> {
    const identity = volumeIdentity(pool, name)
    const { data } = await this.transport.read(
      `${this.collection(identity.pool)}/${encodeURIComponent(identity.volume)}`,
      'GET',
      { signal: AbortSignal.timeout(READ_TIMEOUT_MS) },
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
    await this.transport.operation(`${this.collection(identity.pool)}/${encodeURIComponent(identity.volume)}`, 'DELETE')
  }

  private collection(pool: string): string {
    return `/storage-pools/${encodeURIComponent(pool)}/volumes/custom`
  }
}
