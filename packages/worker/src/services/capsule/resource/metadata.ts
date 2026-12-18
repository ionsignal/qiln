import { z } from 'zod'
import {
  CapsuleBlueprintAbsolutePathSchema,
  CapsuleRootfsImagePinSchema,
  CapsuleVolumeIdentityComponentSchema,
  CapsuleVolumeSourcePinSchema,
} from '@qiln/core/server'
import { IncusError } from '../../../errors'
import type { ProvisioningFileTarget } from './bootstrap/targets'

export const ProjectResourceMetadataSchema = z
  .object({
    namespace: CapsuleVolumeIdentityComponentSchema,
  })
  .strict()

export const InstanceResourceMetadataSchema = ProjectResourceMetadataSchema.extend({
  instanceName: CapsuleVolumeIdentityComponentSchema,
  rootfsImagePin: CapsuleRootfsImagePinSchema,
}).strict()

/**
 * The resource identity always describes the capsule-owned destination.
 *
 * A source pin records clone provenance only. It never authorizes deletion of
 * a shared seed, an ordinary Blueprint source, or a fork's origin snapshot.
 * Builders have no source pin because they retain their installation volume.
 */
export const VolumeResourceMetadataSchema = ProjectResourceMetadataSchema.extend({
  pool: CapsuleVolumeIdentityComponentSchema,
  volumeName: CapsuleVolumeIdentityComponentSchema,
  mountPath: CapsuleBlueprintAbsolutePathSchema,
  versioned: z.boolean(),
  source: CapsuleVolumeSourcePinSchema.nullable(),
}).strict()

export const BindMountResourceMetadataSchema = ProjectResourceMetadataSchema.extend({
  hostPath: CapsuleBlueprintAbsolutePathSchema,
  mountPath: CapsuleBlueprintAbsolutePathSchema,
  readonly: z.boolean(),
  shifted: z.boolean(),
}).strict()

const ProvisioningFileMetadataSchema = ProjectResourceMetadataSchema.extend({
  instanceName: CapsuleVolumeIdentityComponentSchema,
  path: CapsuleBlueprintAbsolutePathSchema,
}).strict()

export const InstanceProvisioningFileResourceMetadataSchema = ProvisioningFileMetadataSchema.extend({
  target: z.literal('instance'),
}).strict()

export const VolumeProvisioningFileResourceMetadataSchema = ProvisioningFileMetadataSchema.extend({
  target: z.literal('volume'),
  pool: CapsuleVolumeIdentityComponentSchema,
  volumeName: CapsuleVolumeIdentityComponentSchema,
  internalPath: CapsuleBlueprintAbsolutePathSchema,
}).strict()

export const ProvisioningFileResourceMetadataSchema = z.discriminatedUnion('target', [
  InstanceProvisioningFileResourceMetadataSchema,
  VolumeProvisioningFileResourceMetadataSchema,
])

export type ProjectResourceMetadata = z.infer<typeof ProjectResourceMetadataSchema>
export type InstanceResourceMetadata = z.infer<typeof InstanceResourceMetadataSchema>
export type VolumeResourceMetadata = z.infer<typeof VolumeResourceMetadataSchema>
export type BindMountResourceMetadata = z.infer<typeof BindMountResourceMetadataSchema>
export type ProvisioningFileResourceMetadata = z.infer<typeof ProvisioningFileResourceMetadataSchema>

function parseResourceMetadata<TSchema extends z.ZodType>(
  schema: TSchema,
  value: unknown,
  context: string,
): z.infer<TSchema> {
  const parsed = schema.safeParse(value)
  if (!parsed.success) {
    throw new IncusError(`Invalid ${context}.`, 'VALIDATION_ERROR', z.treeifyError(parsed.error))
  }
  return parsed.data
}

export function parseProjectResourceMetadata(value: unknown): ProjectResourceMetadata {
  return parseResourceMetadata(ProjectResourceMetadataSchema, value, 'capsule project resource metadata')
}

export function parseInstanceResourceMetadata(value: unknown): InstanceResourceMetadata {
  return parseResourceMetadata(InstanceResourceMetadataSchema, value, 'capsule instance resource metadata')
}

export function parseVolumeResourceMetadata(value: unknown): VolumeResourceMetadata {
  return parseResourceMetadata(VolumeResourceMetadataSchema, value, 'capsule volume resource metadata')
}

export function parseBindMountResourceMetadata(value: unknown): BindMountResourceMetadata {
  return parseResourceMetadata(BindMountResourceMetadataSchema, value, 'capsule bind mount resource metadata')
}

export function parseProvisioningFileResourceMetadata(value: unknown): ProvisioningFileResourceMetadata {
  return parseResourceMetadata(
    ProvisioningFileResourceMetadataSchema,
    value,
    'capsule provisioning file resource metadata',
  )
}

/**
 * Metadata deliberately carries no capsule name. Names are presentation and
 * must not feed the immutable inventory digest.
 */
export function createProvisioningFileResourceMetadata(
  namespace: string,
  instanceName: string,
  filePath: string,
  target: ProvisioningFileTarget,
): ProvisioningFileResourceMetadata {
  return ProvisioningFileResourceMetadataSchema.parse({
    namespace,
    instanceName,
    path: filePath,
    ...target,
  })
}
