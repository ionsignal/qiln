import { z } from 'zod'
import { CapsuleBlueprintDigestSchema } from '../blueprint/catalog'

export const CapsuleResourceType = {
  INCUS_PROJECT: 'incus_project',
  INCUS_INSTANCE: 'incus_instance',
  ZFS_VOLUME: 'zfs_volume',
  BIND_MOUNT: 'bind_mount',
  PROVISIONING_FILE: 'provisioning_file',
} as const

export type CapsuleResourceTypeValue = (typeof CapsuleResourceType)[keyof typeof CapsuleResourceType]

export const CapsuleResourceTypeValues = [
  CapsuleResourceType.INCUS_PROJECT,
  CapsuleResourceType.INCUS_INSTANCE,
  CapsuleResourceType.ZFS_VOLUME,
  CapsuleResourceType.BIND_MOUNT,
  CapsuleResourceType.PROVISIONING_FILE,
] as const

export const CapsuleResourceTypeSchema = z.enum(CapsuleResourceTypeValues)

export const CapsuleResourceStatus = {
  PLANNED: 'planned',
  CREATING: 'creating',
  CREATED: 'created',
  DELETING: 'deleting',
  DELETED: 'deleted',
  ADOPTED: 'adopted',
  MISSING: 'missing',
  ERROR: 'error',
} as const

export type CapsuleResourceStatusValue = (typeof CapsuleResourceStatus)[keyof typeof CapsuleResourceStatus]

export const CapsuleResourceStatusValues = [
  CapsuleResourceStatus.PLANNED,
  CapsuleResourceStatus.CREATING,
  CapsuleResourceStatus.CREATED,
  CapsuleResourceStatus.DELETING,
  CapsuleResourceStatus.DELETED,
  CapsuleResourceStatus.ADOPTED,
  CapsuleResourceStatus.MISSING,
  CapsuleResourceStatus.ERROR,
] as const

export const CapsuleResourceStatusSchema = z.enum(CapsuleResourceStatusValues)

export const CapsuleResourceCleanupPolicy = {
  DELETE_WITH_CAPSULE: 'delete_with_capsule',
  RETAIN: 'retain',
  EXTERNAL: 'external',
} as const

export type CapsuleResourceCleanupPolicyValue =
  (typeof CapsuleResourceCleanupPolicy)[keyof typeof CapsuleResourceCleanupPolicy]

export const CapsuleResourceCleanupPolicyValues = [
  CapsuleResourceCleanupPolicy.DELETE_WITH_CAPSULE,
  CapsuleResourceCleanupPolicy.RETAIN,
  CapsuleResourceCleanupPolicy.EXTERNAL,
] as const

export const CapsuleResourceCleanupPolicySchema = z.enum(CapsuleResourceCleanupPolicyValues)

/**
 * Immutable digest of the complete resource identity planned before the first
 * provider mutation.
 */
export const CapsuleResourceInventoryDigestSchema = CapsuleBlueprintDigestSchema

export type CapsuleResourceInventoryDigest = z.infer<typeof CapsuleResourceInventoryDigestSchema>
