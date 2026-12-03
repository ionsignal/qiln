import { IncusError } from '../../../errors'

const MAX_STORAGE_IDENTITY_LENGTH = 255
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/

export interface IncusCustomVolumeIdentity {
  pool: string
  volume: string
}

export interface IncusStorageSnapshotIdentity {
  pool: string
  sourceVolume: string
  snapshotName: string
}

function assertIdentity(value: string, field: string): void {
  if (
    value.length === 0 ||
    value.trim() !== value ||
    value.length > MAX_STORAGE_IDENTITY_LENGTH ||
    value.includes('/') ||
    CONTROL_CHARACTER_PATTERN.test(value)
  ) {
    throw new IncusError(`Incus storage ${field} is invalid.`, 'VALIDATION_ERROR', {
      field,
      value,
      maxLength: MAX_STORAGE_IDENTITY_LENGTH,
    })
  }
}

/**
 * Validates one exact custom-volume provider identity.
 *
 * Pool and volume names are accepted only as concrete Incus endpoint
 * components.
 */
export function volumeIdentity(pool: string, volume: string): IncusCustomVolumeIdentity {
  assertIdentity(pool, 'pool')
  assertIdentity(volume, 'volume')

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

  assertIdentity(snapshotName, 'snapshot name')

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
