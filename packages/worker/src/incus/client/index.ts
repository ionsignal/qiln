import { IncusTransport } from './transport/client'
import { ProjectTransport } from './transport/project'
import { IncusFilesClient } from './files'
import { IncusImagesClient } from './images'
import { IncusInstancesClient } from './instances'
import { IncusOperationsClient } from './operations'
import { IncusProjectsClient } from './projects'
import { IncusResourcesClient } from './resources'
import { IncusStorageClient } from './storage/index'
import type { WorkerIncusConfig } from '../../types'

export * from './schemas/response'
export * from './schemas/state'
export * from './schemas/instance'
export * from './schemas/storage'
export * from './schemas/project'
export * from './schemas/image'
export * from './images'

export class IncusClient {
  private readonly transport: IncusTransport

  public readonly instances: IncusInstancesClient
  public readonly files: IncusFilesClient
  public readonly images: IncusImagesClient
  public readonly storage: IncusStorageClient
  public readonly projects: IncusProjectsClient
  public readonly resources: IncusResourcesClient

  constructor(config: WorkerIncusConfig = {}) {
    this.transport = new IncusTransport(config)
    const defaultProject = config.project ?? 'default'
    const scoped = new ProjectTransport(this.transport, defaultProject)
    this.projects = new IncusProjectsClient(this.transport)
    this.images = new IncusImagesClient(this.transport)
    this.resources = new IncusResourcesClient(this.transport)
    this.instances = new IncusInstancesClient(scoped)
    this.files = new IncusFilesClient(scoped)
    this.storage = new IncusStorageClient(scoped)
  }

  /**
   * Pre-flight check to ensure transport connectivity.
   */
  public async init(): Promise<void> {
    await this.transport.init()
  }

  /**
   * Gracefully closes the WebSocket event stream and rejects all in-flight
   * operations.
   */
  public destroy(): void {
    this.transport.destroy()
  }

  /**
   * Returns a set of sub-clients that are strictly scoped to a specific Incus
   * project, reusing the underlying WebSocket connection to prevent resource
   * exhaustion.
   *
   * The existing method name is retained because capsule services outside this
   * refactor scope call it directly.
   */
  public project(project: string) {
    const transport = new ProjectTransport(this.transport, project)
    return {
      instances: new IncusInstancesClient(transport),
      operations: new IncusOperationsClient(transport),
      files: new IncusFilesClient(transport),
      storage: new IncusStorageClient(transport),
    }
  }
}
