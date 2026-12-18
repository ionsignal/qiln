import type { CapsuleRootfsImagePin, CapsuleVolumeSourcePin } from '@qiln/core/server'
import type { IncusDeviceMap } from '../../../incus/client'
import type { IncusFilePushOptions } from '../../../incus/client/types'
import type { ProvisioningFileTarget } from './bootstrap/targets'

/**
 * A provider snapshot identity before its creation time has been observed.
 */
export type VolumeSourceRef = Omit<CapsuleVolumeSourcePin, 'createdAt'>

/**
 * Destination identity is independent of the optional clone source.
 *
 * The create planner supplies explicit destination configuration, including
 * initial ownership for fresh writable volumes. Clones retain their source
 * filesystem contents and ownership.
 */
export interface VolumeCreateInput {
  pool: string
  volumeName: string
  source: CapsuleVolumeSourcePin | null
  config: Record<string, string>
}

export type VolumeDeleteInput = Pick<VolumeCreateInput, 'pool' | 'volumeName'>

/**
 * Both minimal installation and final capsule instances use the same pinned
 * image creation capability. The planner owns their different configurations.
 */
export interface InstanceCreateInput {
  instanceName: string
  rootfsImagePin: CapsuleRootfsImagePin
  config: Record<string, string>
  devices: IncusDeviceMap
}

export interface ProvisioningFileWriteInput {
  path: string
  content: string
  target: ProvisioningFileTarget
  options: IncusFilePushOptions
}
