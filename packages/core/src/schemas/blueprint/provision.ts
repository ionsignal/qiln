import { z } from 'zod'
import { isCanonicalAbsolutePosixPath } from '../posix'

export const CapsuleBlueprintConfigMapSchema = z.record(z.string(), z.string())

export const CapsuleBlueprintIdentifierSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(
    /^[a-zA-Z0-9](?:[a-zA-Z0-9_-]{0,98}[a-zA-Z0-9])?$/,
    'Blueprint identifiers must be alphanumeric and may contain internal hyphens or underscores.',
  )

export const CapsuleBlueprintAbsolutePathSchema = z.string().refine(isCanonicalAbsolutePosixPath, {
  message: 'Blueprint paths must be canonical absolute POSIX paths.',
})

export const CapsuleBlueprintVolumeTypeSchema = z.enum(['clone', 'empty', 'bind'])

export const CapsuleBlueprintBaseVolumeSchema = z.object({
  name: CapsuleBlueprintIdentifierSchema,
  mount_path: CapsuleBlueprintAbsolutePathSchema,
  readonly: z.boolean().default(false),
  shifted: z.boolean().default(true),
})

/**
 * Clones a seed snapshot from the default project. Create acceptance pins the
 * exact snapshot identity, so later reconstruction never resolves this name
 * again. The storage pool is a host binding, never a Blueprint value.
 */
export const CapsuleBlueprintCloneVolumeSchema = CapsuleBlueprintBaseVolumeSchema.extend({
  type: z.literal('clone'),
  source: z
    .object({
      volume: z.string().trim().min(1),
      snapshot: z.string().trim().min(1),
    })
    .strict(),
}).strict()

export const CapsuleBlueprintEmptyVolumeSchema = CapsuleBlueprintBaseVolumeSchema.extend({
  type: z.literal('empty'),
  versioned: z.boolean(),
}).strict()

/**
 * Names a host directory binding. The host maps the binding to a path at create
 * acceptance, and the capsule pins the resolved path.
 */
export const CapsuleBlueprintBindMountVolumeSchema = CapsuleBlueprintBaseVolumeSchema.extend({
  type: z.literal('bind'),
  binding: CapsuleBlueprintIdentifierSchema,
}).strict()

export const CapsuleBlueprintVolumeDefinitionSchema = z.discriminatedUnion('type', [
  CapsuleBlueprintCloneVolumeSchema,
  CapsuleBlueprintEmptyVolumeSchema,
  CapsuleBlueprintBindMountVolumeSchema,
])

/**
 * Blueprint provisioning supports regular files and directories only.
 *
 * Initial creation may provision rootfs paths and versioned empty volumes.
 * Versioned volume contents are captured and restored through provider
 * snapshots rather than rewritten from provisioning entries. Aggregate
 * Blueprint validation excludes clone, non-versioned, and bind paths.
 */
export const CapsuleBlueprintFileDefinitionSchema = z
  .object({
    path: CapsuleBlueprintAbsolutePathSchema,
    type: z.enum(['file', 'directory']).default('file'),
    uid: z.number().int().nonnegative().default(1000),
    gid: z.number().int().nonnegative().default(1000),
    mode: z
      .string()
      .regex(/^[0-7]{4}$/, 'Blueprint file modes must contain exactly four octal digits.')
      .default('0644'),
    content: z.string().optional(),
  })
  .strict()
  .superRefine((file, context) => {
    if (file.type === 'directory' && file.content !== undefined) {
      context.addIssue({
        code: 'custom',
        path: ['content'],
        message: 'Blueprint directory definitions cannot contain file content.',
      })
    }
  })

/**
 * A GPU requirement, not devices. The host owns the card inventory, so the
 * Worker picks concrete NVIDIA cards when a capsule starts.
 */
export const CapsuleBlueprintAcceleratorSchema = z
  .object({
    type: z.literal('cuda'),
    count: z.number().int().positive(),
  })
  .strict()

export const CapsuleBlueprintRuntimeSchema = z
  .object({
    config: CapsuleBlueprintConfigMapSchema.default({}),
    accelerator: CapsuleBlueprintAcceleratorSchema.optional(),
  })
  .strict()

export type CapsuleBlueprintConfigMap = z.infer<typeof CapsuleBlueprintConfigMapSchema>
export type CapsuleBlueprintIdentifier = z.infer<typeof CapsuleBlueprintIdentifierSchema>
export type CapsuleBlueprintVolumeType = z.infer<typeof CapsuleBlueprintVolumeTypeSchema>
export type CapsuleBlueprintCloneVolume = z.infer<typeof CapsuleBlueprintCloneVolumeSchema>
export type CapsuleBlueprintEmptyVolume = z.infer<typeof CapsuleBlueprintEmptyVolumeSchema>
export type CapsuleBlueprintBindMountVolume = z.infer<typeof CapsuleBlueprintBindMountVolumeSchema>
export type CapsuleBlueprintVolumeDefinition = z.infer<typeof CapsuleBlueprintVolumeDefinitionSchema>
export type CapsuleBlueprintFileDefinition = z.infer<typeof CapsuleBlueprintFileDefinitionSchema>
export type CapsuleBlueprintAccelerator = z.infer<typeof CapsuleBlueprintAcceleratorSchema>
export type CapsuleBlueprintRuntime = z.infer<typeof CapsuleBlueprintRuntimeSchema>
export type CapsuleBlueprintManagedVolume = CapsuleBlueprintCloneVolume | CapsuleBlueprintEmptyVolume

/**
 * Managed volumes are Qiln-created provider volumes. Bind mounts are external
 * host configuration.
 */
export function isManagedVolume(volume: CapsuleBlueprintVolumeDefinition): volume is CapsuleBlueprintManagedVolume {
  return volume.type !== 'bind'
}

/**
 * Versioned volumes are captured by Create Snapshot and restored by fork.
 */
export function isVersionedVolume(volume: CapsuleBlueprintManagedVolume): boolean {
  return volume.type === 'clone' || volume.versioned
}
