import { IncusError } from '../../../errors'
import type { CapsuleRootfsImagePin, CapsuleVolumeSourcePin } from '@qiln/core/server'
import type { IncusClient } from '../../../incus/client/index'
import type { ProjectService } from '../../project'
import type {
  InstanceCreateInput,
  ProvisioningFileWriteInput,
  VolumeCreateInput,
  VolumeDeleteInput,
  VolumeSourceRef,
} from './types'

export class CapsuleResourceDriver {
  constructor(
    private readonly incus: IncusClient,
    private readonly project: ProjectService,
  ) {}

  public async ensureNamespace(ownerId: string): Promise<void> {
    await this.project.ensureNamespace(ownerId)
  }

  public async verifyRootfs(pin: CapsuleRootfsImagePin): Promise<void> {
    await this.incus.images.verify(pin)
  }

  /**
   * Observes the provider's creation time for one exact snapshot.
   */
  public async pinSnapshot(ref: VolumeSourceRef): Promise<CapsuleVolumeSourcePin> {
    const { created_at: createdAt } = await this.incus
      .project(ref.project)
      .storage.snapshots.get(ref.pool, ref.volume, ref.snapshot)
    return { ...ref, createdAt }
  }

  /**
   * A snapshot recreated under the same name has a different creation time.
   */
  public async verifySource(pin: CapsuleVolumeSourcePin): Promise<void> {
    const current = await this.pinSnapshot(pin)
    if (current.createdAt !== pin.createdAt) {
      throw new IncusError('Volume source snapshot no longer matches its pinned identity.', 'CONFLICT', {
        pinnedCreatedAt: pin.createdAt,
        currentCreatedAt: current.createdAt,
      })
    }
  }

  public async createVolume(namespace: string, volume: VolumeCreateInput): Promise<void> {
    const project = this.incus.project(namespace)
    if (volume.source) {
      await project.storage.clone(volume.pool, volume.volumeName, volume.source, volume.config)
      return
    }
    await project.storage.create(volume.pool, volume.volumeName, volume.config)
  }

  public async deleteVolume(namespace: string, volume: VolumeDeleteInput): Promise<void> {
    const project = this.incus.project(namespace)
    await project.storage.delete(volume.pool, volume.volumeName)
  }

  public async createInstance(namespace: string, instance: InstanceCreateInput): Promise<void> {
    const project = this.incus.project(namespace)
    await project.instances.create({
      name: instance.instanceName,
      source: {
        type: 'image',
        fingerprint: instance.rootfsImagePin.fingerprint,
        project: instance.rootfsImagePin.project,
      },
      config: instance.config,
      devices: instance.devices,
    })
  }

  public async deleteInstance(namespace: string, instanceName: string): Promise<void> {
    const project = this.incus.project(namespace)
    await project.instances.delete(instanceName)
  }

  public async writeProvisioningFile(
    namespace: string,
    instanceName: string,
    file: ProvisioningFileWriteInput,
  ): Promise<void> {
    const project = this.incus.project(namespace)
    if (file.target.target === 'volume') {
      await project.storage.files.write(
        file.target.pool,
        file.target.volumeName,
        file.target.internalPath,
        file.content,
        file.options,
      )
      return
    }
    await project.files.write(instanceName, file.path, file.content, file.options)
  }
}
