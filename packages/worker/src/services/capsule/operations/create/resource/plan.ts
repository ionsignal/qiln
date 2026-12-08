import {
  verifyCapsuleBlueprintPin,
  isVersionedVolume,
  CapsuleResourceCleanupPolicy,
  CapsuleResourceType,
} from '@qiln/core/server'
import { interpolate } from '../../../../../utils/template'
import {
  bindMountResourceKey,
  capsuleInstanceName,
  capsuleVolumeName,
  instanceResourceKey,
  projectResourceKey,
  provisioningFileResourceKey,
  volumeResourceKey,
} from '../../../resource/identity'
import { createProvisioningFileResourceMetadata } from '../../../resource/metadata'
import { mergeCloudInit } from '../../../resource/bootstrap/cloudinit'
import {
  resolveFileTarget,
  type AttachedVolume,
  type ProvisioningFileTarget,
} from '../../../resource/bootstrap/targets'
import { IncusError } from '../../../../../errors'
import type { CapsuleResourceInventoryEntry } from '../../../resource/inventory'
import type {
  CapsuleCreateBindMountResource,
  CapsuleCreateProvisioningFileResource,
  CapsuleCreateResourcePlan,
  CapsuleCreateResourcePlanInput,
  CapsuleCreateVolumeResource,
} from './types'
import type { IncusDeviceMap } from '../../../../../incus/client'

/**
 * Maps a deterministic create plan into the immutable resource identity set
 * whose digest is committed before the operation-wide provider-intent fence.
 *
 * Runtime resource status is deliberately excluded because the inventory proof
 * describes planned ownership identity rather than mutable provider progress.
 */
export function createResourceInventoryEntries(
  plan: CapsuleCreateResourcePlan,
): Array<CapsuleResourceInventoryEntry & { metadata: Record<string, unknown> }> {
  return [plan.project, ...plan.bindMounts, ...plan.volumes, plan.instance, ...plan.files].map(resource => ({
    provider: 'incus',
    resourceType: resource.resourceType,
    resourceKey: resource.resourceKey,
    blueprintVolumeName: resource.blueprintVolumeName,
    cleanupPolicy: resource.cleanupPolicy,
    metadata: resource.metadata,
  }))
}

/**
 * Produces the deterministic provider-resource plan for a capsule.
 *
 * Capsule names are presentation only. Incus instance and volume names are
 * derived from the durable capsule UUID so equal names can never collide inside
 * one owner project.
 *
 * `rootfsImagePin` is immutable create-time reconstruction authority. The
 * Blueprint alias remains audit evidence only and must not be resolved during
 * provider execution. `volumeSources` likewise decides which managed volumes
 * are cloned from a pinned snapshot; every other managed volume starts empty.
 */
export class CapsuleCreateResourcePlanner {
  public plan(input: CapsuleCreateResourcePlanInput): CapsuleCreateResourcePlan {
    const { namespace, capsuleId, name, cpu, memory, rootfsImagePin, volumeSources } = input
    // Reuse the verified immutable Blueprint pin before resolving any
    // provisioning target. Clone, non-versioned, and bind paths must never
    // become planned writes.
    const blueprint = verifyCapsuleBlueprintPin(input.blueprintPin).blueprint
    const instanceName = capsuleInstanceName(capsuleId)
    const dynamicDevices: IncusDeviceMap = {}
    const bindMounts: CapsuleCreateBindMountResource[] = []
    const volumes: CapsuleCreateVolumeResource[] = []
    const attachedVolumes: AttachedVolume[] = []
    for (const volume of blueprint.provisioning.volumes) {
      const volumeName = capsuleVolumeName(capsuleId, volume.name)
      if (volume.type === 'bind') {
        dynamicDevices[volume.name] = {
          type: 'disk',
          source: volume.host_path,
          path: volume.mount_path,
          readonly: volume.readonly ? 'true' : 'false',
          shift: volume.shifted ? 'true' : 'false',
        }
        bindMounts.push({
          kind: 'bindMount',
          deviceName: volume.name,
          hostPath: volume.host_path,
          mountPath: volume.mount_path,
          readonly: volume.readonly,
          shifted: volume.shifted,
          resourceType: CapsuleResourceType.BIND_MOUNT,
          resourceKey: bindMountResourceKey(namespace, volume.host_path, volume.mount_path),
          blueprintVolumeName: volume.name,
          cleanupPolicy: CapsuleResourceCleanupPolicy.EXTERNAL,
          metadata: {
            namespace,
            hostPath: volume.host_path,
            mountPath: volume.mount_path,
            readonly: volume.readonly,
            shifted: volume.shifted,
          },
        })
        continue
      }
      const source = volumeSources[volume.name] ?? null
      if (volume.type === 'clone' && source === null) {
        throw new IncusError(`Clone volume '${volume.name}' has no pinned source.`, 'VALIDATION_ERROR', {
          volumeName: volume.name,
        })
      }
      const versioned = isVersionedVolume(volume)
      const config: Record<string, string> = {}
      if (volume.shifted) {
        config['security.shifted'] = 'true'
      }
      volumes.push({
        kind: 'volume',
        versioned,
        deviceName: volume.name,
        pool: volume.pool,
        volumeName,
        mountPath: volume.mount_path,
        readonly: volume.readonly,
        shifted: volume.shifted,
        source,
        config,
        resourceType: CapsuleResourceType.ZFS_VOLUME,
        resourceKey: volumeResourceKey(namespace, volume.pool, volumeName),
        blueprintVolumeName: volume.name,
        cleanupPolicy: CapsuleResourceCleanupPolicy.DELETE_WITH_CAPSULE,
        metadata: {
          namespace,
          pool: volume.pool,
          volumeName,
          mountPath: volume.mount_path,
          versioned,
          source,
        },
      })
      dynamicDevices[volume.name] = {
        type: 'disk',
        pool: volume.pool,
        source: volumeName,
        path: volume.mount_path,
        readonly: volume.readonly ? 'true' : 'false',
      }
      attachedVolumes.push({
        pool: volume.pool,
        volumeName,
        mountPath: volume.mount_path,
        readonly: volume.readonly,
      })
    }

    attachedVolumes.sort((left, right) => right.mountPath.length - left.mountPath.length)

    const config: Record<string, string> = {
      ...blueprint.runtime.config,
      'environment.QILN_TENANT_ID': name,
      'limits.cpu': cpu,
      'limits.memory': memory,
    }
    const writableVolumes = attachedVolumes.filter(volume => !volume.readonly)
    if (writableVolumes.length > 0) {
      const chownCommands = writableVolumes.map(volume => ['chown', '1000:1000', volume.mountPath])
      config['user.vendor-data'] = mergeCloudInit(config['user.vendor-data'], chownCommands)
    }
    const devices: IncusDeviceMap = {
      ...blueprint.runtime.devices,
      ...dynamicDevices,
    }
    return {
      project: {
        kind: 'project',
        namespace,
        resourceType: CapsuleResourceType.INCUS_PROJECT,
        resourceKey: projectResourceKey(namespace),
        blueprintVolumeName: null,
        cleanupPolicy: CapsuleResourceCleanupPolicy.RETAIN,
        metadata: {
          namespace,
        },
      },
      bindMounts,
      volumes,
      instance: {
        kind: 'instance',
        instanceName,
        rootfsImagePin,
        config,
        devices,
        resourceType: CapsuleResourceType.INCUS_INSTANCE,
        resourceKey: instanceResourceKey(namespace, instanceName),
        blueprintVolumeName: null,
        cleanupPolicy: CapsuleResourceCleanupPolicy.DELETE_WITH_CAPSULE,
        metadata: {
          namespace,
          instanceName,
          rootfsImagePin,
        },
      },
      files: this.planProvisioningFiles(blueprint, {
        namespace,
        name,
        instanceName,
        config,
        cpu,
        memory,
        attachedVolumes,
        clonedVolumes: new Set(volumes.filter(volume => volume.source !== null).map(volume => volume.volumeName)),
      }),
      attachedVolumes,
    }
  }

  private planProvisioningFiles(
    blueprint: ReturnType<typeof verifyCapsuleBlueprintPin>['blueprint'],
    input: {
      namespace: string
      name: string
      instanceName: string
      config: Record<string, string>
      cpu: string
      memory: string
      attachedVolumes: AttachedVolume[]
      clonedVolumes: ReadonlySet<string>
    },
  ): CapsuleCreateProvisioningFileResource[] {
    const interpolationContext = {
      name: input.name,
      env: input.config,
      limits: {
        cpu: input.cpu,
        memory: {
          raw: input.memory,
        },
      },
    }

    return blueprint.provisioning.files.flatMap((file): CapsuleCreateProvisioningFileResource[] => {
      const target = resolveFileTarget(file.path, input.attachedVolumes)

      // A cloned volume already holds its content; provisioning must not overwrite it.
      if (target.target === 'volume' && input.clonedVolumes.has(target.volumeName)) {
        return []
      }

      this.assertWritableProvisioningTarget(file.path, target, input.attachedVolumes)

      const content = file.content === undefined ? '' : interpolate(file.content, interpolationContext)
      return [
        {
          kind: 'provisioningFile',
          path: file.path,
          content,
          target,
          options: {
            uid: file.uid,
            gid: file.gid,
            mode: file.mode,
            type: file.type,
          },
          resourceType: CapsuleResourceType.PROVISIONING_FILE,
          resourceKey: provisioningFileResourceKey(input.namespace, input.instanceName, file.path, target),
          blueprintVolumeName: null,
          cleanupPolicy: CapsuleResourceCleanupPolicy.DELETE_WITH_CAPSULE,
          metadata: createProvisioningFileResourceMetadata(input.namespace, input.instanceName, file.path, target),
        },
      ]
    })
  }

  /**
   * Historical blueprint pins may predate the catalog validation invariant. Do
   * not redirect a write beneath a readonly mount to rootfs: the mounted volume
   * would still mask that path at runtime.
   */
  private assertWritableProvisioningTarget(
    filePath: string,
    target: ProvisioningFileTarget,
    attachedVolumes: readonly AttachedVolume[],
  ): void {
    if (target.target !== 'volume') {
      return
    }
    const volume = attachedVolumes.find(
      candidate => candidate.pool === target.pool && candidate.volumeName === target.volumeName,
    )
    if (!volume) {
      throw new IncusError('Provisioning file target does not match a planned attached volume.', 'CONFLICT', {
        filePath,
        pool: target.pool,
        volumeName: target.volumeName,
      })
    }
    if (volume.readonly) {
      throw new IncusError('Provisioning files cannot target a readonly managed volume.', 'CONFLICT', {
        filePath,
        pool: volume.pool,
        volumeName: volume.volumeName,
        mountPath: volume.mountPath,
      })
    }
  }
}
