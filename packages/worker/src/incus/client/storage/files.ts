import { buildIncusFileHeaders } from '../../utils'
import { assertFilePath, volumeIdentity } from './identity'
import type { IIncusTransport, IncusFilePushOptions } from '../types'

/**
 * Client for mutable custom storage-volume files.
 */
export class IncusStorageFilesClient {
  constructor(private readonly transport: IIncusTransport) {}

  public async write(
    pool: string,
    volume: string,
    path: string,
    content: Uint8Array | string,
    options: IncusFilePushOptions = {},
  ): Promise<void> {
    const identity = volumeIdentity(pool, volume)

    assertFilePath(path)

    const queryPath = encodeURIComponent(path)
    const headers = buildIncusFileHeaders(options)
    await this.transport.mutateRaw(
      `/storage-pools/${encodeURIComponent(identity.pool)}/volumes/custom/${encodeURIComponent(identity.volume)}/files?path=${queryPath}`,
      'POST',
      {
        body: content,
        headers,
      },
    )
  }

  public async delete(pool: string, volume: string, path: string): Promise<void> {
    const identity = volumeIdentity(pool, volume)

    assertFilePath(path)

    const queryPath = encodeURIComponent(path)
    await this.transport.mutate(
      `/storage-pools/${encodeURIComponent(identity.pool)}/volumes/custom/${encodeURIComponent(identity.volume)}/files?path=${queryPath}`,
      'DELETE',
    )
  }
}
