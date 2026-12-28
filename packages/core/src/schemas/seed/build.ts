import { z } from 'zod'
import { CapsuleBlueprintAbsolutePathSchema, CapsuleBlueprintConfigMapSchema } from '../blueprint/provision'
import { CapsuleRootfsImageFingerprintSchema } from '../capsule/rootfs'
import { CapsuleVolumeIdentitySchema, CapsuleVolumeSourcePinSchema } from '../capsule/volume'
import { SeedRecipeArchitectureSchema, SeedRecipeDigestSchema } from './recipe'

export const SEED_BUILD_POLICY_VERSION = 1 as const
export const SEED_BUILD_PROJECT = 'default' as const
export const SEED_BUILD_SNAPSHOT = 'ready' as const
export const SEED_BUILD_VOLUME_PREFIX = 'qiln-seed-' as const

export const SeedBuildDigestSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/, {
  message: "Seed build digests must use the format 'sha256:<64 lowercase hex characters>'.",
})

export const SeedCheckoutDigestSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/, {
  message: "Seed checkout digests must use the format 'sha256:<64 lowercase hex characters>'.",
})

export const SeedBuildStatusValues = ['building', 'publishing', 'ready', 'failed', 'cleanup_required'] as const
export const SeedBuildStatusSchema = z.enum(SeedBuildStatusValues)
export const CapsuleSeedRoleValues = ['builder', 'waiter', 'hit'] as const
export const CapsuleSeedRoleSchema = z.enum(CapsuleSeedRoleValues)

/**
 * Effective installation policy, independent of the final capsule runtime.
 *
 * Changing installation semantics requires a new policy version or an explicit
 * change to these inputs. Capsule-specific environment values never belong here.
 */
export const SeedInstallationPolicySchema = z
  .object({
    user: z.int().positive(),
    group: z.int().positive(),
    home: CapsuleBlueprintAbsolutePathSchema,
    path: z.string().min(1),
    config: CapsuleBlueprintConfigMapSchema,
  })
  .strict()

/**
 * Logical identity of a reusable installed environment.
 *
 * The mount path is significant because virtual environments and generated
 * executables may contain absolute paths. Storage placement is recorded
 * separately and never selected again during execution.
 *
 * `checkoutDigest` binds the Worker-owned checkout helper, which is not part of
 * the reviewed recipe files.
 */
export const SeedBuildIdentitySchema = z
  .object({
    policyVersion: z.literal(SEED_BUILD_POLICY_VERSION),
    recipeDigest: SeedRecipeDigestSchema,
    checkoutDigest: SeedCheckoutDigestSchema,
    imageFingerprint: CapsuleRootfsImageFingerprintSchema,
    architecture: SeedRecipeArchitectureSchema,
    mountPath: CapsuleBlueprintAbsolutePathSchema,
    shifted: z.boolean(),
    installation: SeedInstallationPolicySchema,
  })
  .strict()

export const SeedBuildVolumeSchema = z.string().regex(
  /^qiln-seed-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/,
  'Seed volumes must use a build-specific Qiln provider identity.',
)

export const SeedBuildStorageSchema = CapsuleVolumeIdentitySchema.extend({
  project: z.literal(SEED_BUILD_PROJECT),
  volume: SeedBuildVolumeSchema,
  snapshot: z.literal(SEED_BUILD_SNAPSHOT),
  volumeQuotaBytes: z.int().positive(),
}).strict()

/**
 * A published source is the exact shared snapshot, never the builder's
 * application volume or a snapshot in an owner's namespace.
 */
export const SeedPublishedSourceSchema = CapsuleVolumeSourcePinSchema.extend({
  project: z.literal(SEED_BUILD_PROJECT),
  volume: SeedBuildVolumeSchema,
  snapshot: z.literal(SEED_BUILD_SNAPSHOT),
}).strict()

export type SeedBuildDigest = z.infer<typeof SeedBuildDigestSchema>
export type SeedBuildStatus = z.infer<typeof SeedBuildStatusSchema>
export type CapsuleSeedRole = z.infer<typeof CapsuleSeedRoleSchema>
export type SeedInstallationPolicy = z.infer<typeof SeedInstallationPolicySchema>
export type SeedBuildIdentity = z.infer<typeof SeedBuildIdentitySchema>
export type SeedBuildStorage = z.infer<typeof SeedBuildStorageSchema>
export type SeedPublishedSource = z.infer<typeof SeedPublishedSourceSchema>
