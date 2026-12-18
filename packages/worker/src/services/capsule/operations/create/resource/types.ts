import type {
  CapsuleBlueprintIdentifier,
  CapsuleBlueprintPin,
  CapsulePlacementPin,
  CapsuleResourceCleanupPolicyValue,
  CapsuleResourceTypeValue,
  CapsuleRootfsImagePin,
  CapsuleVolumeSourcePin,
  CapsuleVolumeSourcePins,
} from '@qiln/core/server'
import type { IncusDeviceMap } from '../../../../../incus/client'
import type { IncusFilePushOptions } from '../../../../../incus/client/types'
import type { SeedUse } from '../../../../seed'
import type { AttachedVolume, ProvisioningFileTarget } from '../../../resource/bootstrap/targets'

export interface CapsuleCreateResourceInput {
  operationId: string
  capsuleId: string
  ownerId: string
  resourceType: CapsuleResourceTypeValue
  resourceKey: string
  blueprintVolumeName: CapsuleBlueprintIdentifier | null
  cleanupPolicy: CapsuleResourceCleanupPolicyValue
  metadata: Record<string, unknown>
}

export interface CapsuleCreatePlannedResource {
  resourceKey: string
  resourceType: CapsuleResourceTypeValue
  blueprintVolumeName: CapsuleBlueprintIdentifier | null
  cleanupPolicy: CapsuleResourceCleanupPolicyValue
  metadata: Record<string, unknown>
}

export interface CapsuleCreateProjectResource extends CapsuleCreatePlannedResource {
  kind: 'project'
  namespace: string
}

export interface CapsuleCreateBindMountResource extends CapsuleCreatePlannedResource {
  kind: 'bindMount'
  deviceName: string
  hostPath: string
  mountPath: string
  readonly: boolean
  shifted: boolean
}

export interface CapsuleCreateVolumeResource extends CapsuleCreatePlannedResource {
  kind: 'volume'
  versioned: boolean
  deviceName: string
  pool: string
  volumeName: string
  mountPath: string
  readonly: boolean
  shifted: boolean
  source: CapsuleVolumeSourcePin | null
  config: Record<string, string>
}

export interface CapsuleCreateInstanceResource extends CapsuleCreatePlannedResource {
  kind: 'instance'
  instanceName: string
  rootfsImagePin: CapsuleRootfsImagePin
  config: Record<string, string>
  devices: IncusDeviceMap
}

export interface CapsuleCreateProvisioningFileResource extends CapsuleCreatePlannedResource {
  kind: 'provisioningFile'
  path: string
  content: string
  target: ProvisioningFileTarget
  options: IncusFilePushOptions
}

export interface CapsuleCreateInstallationPlan {
  volume: CapsuleCreateVolumeResource
  instance: CapsuleCreateInstanceResource
}

export interface CapsuleCreateResourcePlan {
  project: CapsuleCreateProjectResource
  bindMounts: CapsuleCreateBindMountResource[]
  volumes: CapsuleCreateVolumeResource[]
  instance: CapsuleCreateInstanceResource
  installation: CapsuleCreateInstallationPlan | null
  files: CapsuleCreateProvisioningFileResource[]
  attachedVolumes: AttachedVolume[]
}

export interface CapsuleCreateResourcePlanInput {
  namespace: string
  capsuleId: string
  name: string
  cpu: string
  memory: string
  blueprintPin: CapsuleBlueprintPin
  rootfsImagePin: CapsuleRootfsImagePin
  placement: CapsulePlacementPin
  volumeSources: CapsuleVolumeSourcePins
  seed: SeedUse | null
}
