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
import {
  resolveFileTarget,
  type AttachedVolume,
  type ProvisioningFileTarget,
} from '../../../resource/bootstrap/targets'
import { IncusError } from '../../../../../errors'
import { installationPolicy } from '../../../../seed'
import { installationPlan } from './installation'
import type { CapsuleResourceInventoryEntry } from '../../../resource/inventory'
import type {
  CapsuleCreateBindMountResource,
  CapsuleCreateInstanceResource,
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
 * Installation uses the same instance and application volume as the final
 * capsule. Shared seed resources belong to the independent publication ledger.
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
 * provider execution. `volumeSources` includes any resolved seed consumer pin.
 *
 * `placement` supplies every host-owned value: the pool, network, ACL, volume
 * quota, and bind paths. GPUs are not planned here, because they are assigned
 * when the capsule starts.
 */
export class CapsuleCreateResourcePlanner {
  public plan(input: CapsuleCreateResourcePlanInput): CapsuleCreateResourcePlan {
    const { namespace, capsuleId, name, cpu, memory, rootfsImagePin, placement, volumeSources, seed } = input
    const blueprint = verifyCapsuleBlueprintPin(input.blueprintPin).blueprint
    const instanceName = capsuleInstanceName(capsuleId)
    const dynamicDevices: IncusDeviceMap = {}
    const bindMounts: CapsuleCreateBindMountResource[] = []
    const volumes: CapsuleCreateVolumeResource[] = []
    const attachedVolumes: AttachedVolume[] = []
    for (const volume of blueprint.provisioning.volumes) {
      const volumeName = capsuleVolumeName(capsuleId, volume.name)
      if (volume.type === 'bind') {
        if (!Object.hasOwn(placement.binds, volume.name)) {
          throw new IncusError('A Blueprint bind mount has no accepted host placement.', 'CONFLICT', {
            volumeName: volume.name,
          })
        }
        const hostPath = placement.binds[volume.name]
        dynamicDevices[volume.name] = {
          type: 'disk',
          source: hostPath,
          path: volume.mount_path,
          readonly: volume.readonly ? 'true' : 'false',
          shift: volume.shifted ? 'true' : 'false',
        }
        bindMounts.push({
          kind: 'bindMount',
          deviceName: volume.name,
          hostPath,
          mountPath: volume.mount_path,
          readonly: volume.readonly,
          shifted: volume.shifted,
          resourceType: CapsuleResourceType.BIND_MOUNT,
          resourceKey: bindMountResourceKey(namespace, hostPath, volume.mount_path),
          blueprintVolumeName: volume.name,
          cleanupPolicy: CapsuleResourceCleanupPolicy.EXTERNAL,
          metadata: {
            namespace,
            hostPath,
            mountPath: volume.mount_path,
            readonly: volume.readonly,
            shifted: volume.shifted,
          },
        })
        continue
      }
      const source = Object.hasOwn(volumeSources, volume.name) ? volumeSources[volume.name] : null
      const recipeTarget = seed?.binding.volumeName === volume.name
      const builder = recipeTarget && seed?.binding.role === 'builder'
      if ((volume.type === 'clone' || (recipeTarget && !builder)) && source === null) {
        throw new IncusError(`Volume '${volume.name}' has no required pinned source.`, 'VALIDATION_ERROR', {
          volumeName: volume.name,
        })
      }
      const versioned = isVersionedVolume(volume)
      if (source && (!versioned || builder || source.pool !== placement.pool)) {
        throw new IncusError('Managed volume source contradicts the accepted storage boundary.', 'CONFLICT', {
          volumeName: volume.name,
        })
      }
      const config: Record<string, string> = {
        size: String(placement.volumeQuotaBytes),
      }
      if (volume.shifted) {
        config['security.shifted'] = 'true'
      }
      // Fresh writable volumes need ownership before any guest boot. Clones
      // retain their source filesystem ownership and are never reinitialized.
      if (source === null && !volume.readonly) {
        config['initial.uid'] = String(installationPolicy.user)
        config['initial.gid'] = String(installationPolicy.group)
        config['initial.mode'] = '0755'
      }
      if (builder && seed) {
        config['user.qiln.seed_source_id'] = seed.build.id
      }
      volumes.push({
        kind: 'volume',
        versioned,
        deviceName: volume.name,
        pool: placement.pool,
        volumeName,
        mountPath: volume.mount_path,
        readonly: volume.readonly,
        shifted: volume.shifted,
        source,
        config,
        resourceType: CapsuleResourceType.ZFS_VOLUME,
        resourceKey: volumeResourceKey(namespace, placement.pool, volumeName),
        blueprintVolumeName: volume.name,
        cleanupPolicy: CapsuleResourceCleanupPolicy.DELETE_WITH_CAPSULE,
        metadata: {
          namespace,
          pool: placement.pool,
          volumeName,
          mountPath: volume.mount_path,
          versioned,
          source,
        },
      })
      dynamicDevices[volume.name] = {
        type: 'disk',
        pool: placement.pool,
        source: volumeName,
        path: volume.mount_path,
        readonly: volume.readonly ? 'true' : 'false',
      }
      attachedVolumes.push({
        pool: placement.pool,
        volumeName,
        mountPath: volume.mount_path,
        readonly: volume.readonly,
      })
    }

    attachedVolumes.sort((left, right) => right.mountPath.length - left.mountPath.length)

    const config: Record<string, string> = {
      ...(blueprint.recipe ? installationPolicy.config : {}),
      ...blueprint.runtime.config,
      'environment.QILN_TENANT_ID': name,
      'limits.cpu': cpu,
      'limits.memory': memory,
    }
    const devices: IncusDeviceMap = {
      root: {
        type: 'disk',
        pool: placement.pool,
        path: '/',
      },
      eth0: {
        type: 'nic',
        network: placement.network,
        'security.acls': placement.acl,
        // A bound ACL rejects any egress that none of its rules allows.
        'security.acls.default.egress.action': 'allow',
        'security.ipv4_filtering': 'true',
        'security.mac_filtering': 'true',
      },
      ...dynamicDevices,
    }
    const instance: CapsuleCreateInstanceResource = {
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
      instance,
      installation: installationPlan(seed, instance, volumes),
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
   * Do not redirect a write beneath a readonly mount to rootfs: the mounted
   * volume would still mask that path at runtime.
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
      })
    }
  }
}
