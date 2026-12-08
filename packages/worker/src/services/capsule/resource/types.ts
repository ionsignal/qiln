import type { CapsuleRootfsImagePin, CapsuleVolumeSourcePin } from '@qiln/core/server'
import type { IncusDeviceMap } from '../../../incus/client'
import type { IncusFilePushOptions } from '../../../incus/client/types'
import type { ProvisioningFileTarget } from './bootstrap/targets'

/**
 * A provider snapshot identity before its creation time has been observed.
 */
export type VolumeSourceRef = Omit<CapsuleVolumeSourcePin, 'createdAt'>

export interface VolumeCreateInput {
  pool: string
  volumeName: string
  source: CapsuleVolumeSourcePin | null
  config: Record<string, string>
}

export interface VolumeDeleteInput {
  pool: string
  volumeName: string
}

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
