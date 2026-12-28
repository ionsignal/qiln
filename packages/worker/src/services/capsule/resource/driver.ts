import {
  CapsuleVolumeSourcePinSchema,
  SEED_BUILD_PROJECT,
  type CapsuleRootfsImagePin,
  type CapsuleVolumeSourcePin,
} from '@qiln/core/server'
import { IncusError } from '../../../errors'
import type {
  InstanceCreateInput,
  ProvisioningFileWriteInput,
  VolumeCreateInput,
  VolumeDeleteInput,
  VolumeSourceRef,
} from './types'
import type { IncusClient } from '../../../incus/client/index'
import type { ProjectService } from '../../project'

/**
 * Provider capability for capsule-owned resources.
 */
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

  public async pinSnapshot(ref: VolumeSourceRef): Promise<CapsuleVolumeSourcePin> {
    const { project, pool, volume, snapshot } = ref
    const { created_at: createdAt } = await this.incus.project(project).storage.snapshots.get(pool, volume, snapshot)
    return CapsuleVolumeSourcePinSchema.parse({
      project,
      pool,
      volume,
      snapshot,
      createdAt,
    })
  }

  public async verifySource(pin: CapsuleVolumeSourcePin): Promise<void> {
    const current = await this.pinSnapshot(pin)
    if (current.createdAt !== pin.createdAt) {
      throw new IncusError(
        'Volume source snapshot no longer matches its pinned identity.',
        'CONFLICT',
        {
          pinnedCreatedAt: pin.createdAt,
          currentCreatedAt: current.createdAt,
        },
        'SOURCE_CHANGED',
      )
    }
  }

  public async createVolume(namespace: string, volume: VolumeCreateInput): Promise<void> {
    const { storage } = this.capsuleProject(namespace)
    const { pool, volumeName, source, config } = volume
    if (source) {
      await storage.clone(pool, volumeName, source, config)
      return
    }
    await storage.create(pool, volumeName, config)
  }

  public async deleteVolume(namespace: string, volume: VolumeDeleteInput): Promise<void> {
    const { storage } = this.capsuleProject(namespace)
    await storage.delete(volume.pool, volume.volumeName)
  }

  public async createInstance(namespace: string, instance: InstanceCreateInput): Promise<void> {
    const { instances } = this.capsuleProject(namespace)
    await instances.create({
      name: instance.instanceName,
      source: {
        type: 'image',
        fingerprint: instance.rootfsImagePin.fingerprint,
        project: instance.rootfsImagePin.project,
      },
      profiles: [],
      config: instance.config,
      devices: instance.devices,
    })
  }

  public async configureInstance(
    namespace: string,
    initial: InstanceCreateInput,
    desired: InstanceCreateInput,
  ): Promise<void> {
    const { instances } = this.capsuleProject(namespace)
    await instances.configureOffline(
      desired.instanceName,
      { config: initial.config, devices: initial.devices },
      { config: desired.config, devices: desired.devices },
    )
  }

  public async deleteInstance(namespace: string, instanceName: string): Promise<void> {
    const { instances } = this.capsuleProject(namespace)
    await instances.delete(instanceName)
  }

  public async writeProvisioningFile(
    namespace: string,
    instanceName: string,
    file: ProvisioningFileWriteInput,
  ): Promise<void> {
    const project = this.capsuleProject(namespace)
    const { target, content, options } = file
    if (target.target === 'volume') {
      await project.storage.files.write(target.pool, target.volumeName, target.internalPath, content, options)
      return
    }
    await project.files.write(instanceName, file.path, content, options)
  }

  private capsuleProject(namespace: string) {
    if (namespace.trim() === '' || namespace !== namespace.trim() || namespace === SEED_BUILD_PROJECT) {
      throw new IncusError('Capsule resource mutations require an owner project.', 'CONFLICT')
    }
    return this.incus.project(namespace)
  }
}
