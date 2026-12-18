import { isManagedVolume, type CapsuleBlueprint } from '@qiln/core/server'
import { IncusError } from '../../../errors'
import type { ProvisioningFileTarget } from './bootstrap/targets'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const MAX_INCUS_VOLUME_NAME_LENGTH = 64

function capsuleProviderPrefix(capsuleId: string): string {
  if (!UUID_PATTERN.test(capsuleId)) {
    throw new IncusError('Capsule provider identity requires a valid capsule UUID.', 'VALIDATION_ERROR', {
      capsuleId,
    })
  }
  return `qiln-${capsuleId.toLowerCase()}`
}

/**
 * Derives the Incus instance identity from the durable capsule UUID.
 *
 * Capsule names are presentation only and can change without touching provider
 * identities.
 */
export function capsuleInstanceName(capsuleId: string): string {
  return capsuleProviderPrefix(capsuleId)
}

/**
 * Derives one managed Incus volume identity from the durable capsule UUID and
 * stable Blueprint volume identity.
 *
 * Historical identity derivation must remain independent of admission policy.
 * Never truncate or silently rename a recorded provider resource.
 */
export function capsuleVolumeName(capsuleId: string, volumeName: string): string {
  return `${capsuleProviderPrefix(capsuleId)}-${volumeName}`
}

/**
 * Validate provider naming limits before committing a new capsule. Bind
 * mounts are device names, not custom storage volumes. Snapshot names use
 * the same UUID and Blueprint-name layout as managed volumes.
 */
export function assertVolumeNames(capsuleId: string, blueprint: CapsuleBlueprint): void {
  for (const volume of blueprint.provisioning.volumes) {
    if (!isManagedVolume(volume)) {
      continue
    }
    const name = capsuleVolumeName(capsuleId, volume.name)
    if (name.length > MAX_INCUS_VOLUME_NAME_LENGTH) {
      throw new IncusError('Generated capsule volume identity exceeds the Incus name limit.', 'VALIDATION_ERROR', {
        volumeName: volume.name,
        length: name.length,
        maxLength: MAX_INCUS_VOLUME_NAME_LENGTH,
      })
    }
  }
}

export function projectResourceKey(namespace: string): string {
  return `incus:project:${namespace}`
}

export function instanceResourceKey(namespace: string, instanceName: string): string {
  return `incus:instance:${namespace}:${instanceName}`
}

export function volumeResourceKey(namespace: string, pool: string, volumeName: string): string {
  return `incus:storage-volume:${namespace}:${pool}:${volumeName}`
}

export function bindMountResourceKey(namespace: string, hostPath: string, mountPath: string): string {
  return `incus:bind-mount:${namespace}:${hostPath}:${mountPath}`
}

export function provisioningFileResourceKey(
  namespace: string,
  instanceName: string,
  filePath: string,
  target: ProvisioningFileTarget,
): string {
  const identity =
    target.target === 'volume'
      ? [namespace, 'volume', target.pool, target.volumeName, target.internalPath]
      : [namespace, 'instance', instanceName, filePath]
  return `incus:provisioning-file:${identity.map(encodeURIComponent).join(':')}`
}
