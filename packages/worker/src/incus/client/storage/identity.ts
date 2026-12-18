import { CapsuleVolumeIdentityComponentSchema } from '@qiln/core/server'
import { IncusError } from '../../../errors'

export interface IncusCustomVolumeIdentity {
  pool: string
  volume: string
}

export interface IncusStorageSnapshotIdentity {
  pool: string
  sourceVolume: string
  snapshotName: string
}

export function assertStorageIdentity(value: string, field: string): void {
  if (!CapsuleVolumeIdentityComponentSchema.safeParse(value).success) {
    throw new IncusError(`Incus storage ${field} is invalid.`, 'VALIDATION_ERROR', { field })
  }
}

/**
 * Validates one exact custom-volume provider identity.
 *
 * Pool and volume names are accepted only as concrete Incus endpoint
 * components.
 */
export function volumeIdentity(pool: string, volume: string): IncusCustomVolumeIdentity {
  assertStorageIdentity(pool, 'pool')
  assertStorageIdentity(volume, 'volume')
  return {
    pool,
    volume,
  }
}

/**
 * Validates one exact custom-volume snapshot identity so snapshot creation,
 * inspection, and deletion apply identical component rules.
 */
export function snapshotIdentity(
  pool: string,
  sourceVolume: string,
  snapshotName: string,
): IncusStorageSnapshotIdentity {
  const source = volumeIdentity(pool, sourceVolume)
  assertStorageIdentity(snapshotName, 'snapshot name')
  return {
    pool: source.pool,
    sourceVolume: source.volume,
    snapshotName,
  }
}

/**
 * Validates a canonical absolute POSIX path used by the custom-volume Files
 * API.
 *
 * Paths are validated independently from provider identities because `/` is
 * structural path syntax here rather than an encoded endpoint component.
 */
export function assertFilePath(value: string): void {
  if (value === '/') {
    return
  }
  if (!value.startsWith('/') || value.endsWith('/') || value.includes('\0')) {
    throw new IncusError('Incus storage file path must be a canonical absolute POSIX path.', 'VALIDATION_ERROR', {
      path: value,
    })
  }
  const segments = value.slice(1).split('/')
  if (segments.some(segment => segment === '' || segment === '.' || segment === '..')) {
    throw new IncusError('Incus storage file path must be a canonical absolute POSIX path.', 'VALIDATION_ERROR', {
      path: value,
    })
  }
}
