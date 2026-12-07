import { IncusError } from '../../../errors'
import type { ProvisioningFileTarget } from './bootstrap/targets'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const MAX_INCUS_IDENTITY_LENGTH = 255

function encodeResourceKeySegment(value: string): string {
  return encodeURIComponent(value)
}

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
 */
export function capsuleVolumeName(capsuleId: string, volumeName: string): string {
  const name = `${capsuleProviderPrefix(capsuleId)}-${volumeName}`
  if (name.length > MAX_INCUS_IDENTITY_LENGTH) {
    throw new IncusError('Generated capsule volume identity is too long.', 'VALIDATION_ERROR', {
      capsuleId,
      volumeName,
      length: name.length,
      maxLength: MAX_INCUS_IDENTITY_LENGTH,
    })
  }
  return name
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
  if (target.target === 'volume') {
    return [
      'incus',
      'provisioning-file',
      encodeResourceKeySegment(namespace),
      'volume',
      encodeResourceKeySegment(target.pool),
      encodeResourceKeySegment(target.volumeName),
      encodeResourceKeySegment(target.internalPath),
    ].join(':')
  }
  return [
    'incus',
    'provisioning-file',
    encodeResourceKeySegment(namespace),
    'instance',
    encodeResourceKeySegment(instanceName),
    encodeResourceKeySegment(filePath),
  ].join(':')
}
