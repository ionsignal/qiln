import { z } from 'zod'
import { CapsuleBlueprintIdentifierSchema } from '../blueprint/provision'
import { CapsuleRootfsImageFingerprintSchema } from '../capsule/rootfs'

export const SEED_RECIPE_SCHEMA_VERSION = 1 as const

/**
 * A recipe is exactly these files. `install.sh` is the only entrypoint, and
 * dependency resolution belongs to `uv.lock` at authoring time, never to
 * installation.
 */
export const SeedRecipeFileNames = ['recipe.yaml', 'install.sh', 'pyproject.toml', 'uv.lock'] as const
export const SeedRecipeArchitectureSchema = z.literal('amd64')
export const SeedRecipeRevisionSchema = z.number().int().positive()
export const SeedRecipeDigestSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/, {
  message: "Seed recipe digests must use the format 'sha256:<64 lowercase hex characters>'.",
})

export type SeedRecipeFileName = (typeof SeedRecipeFileNames)[number]

const RepositorySchema = z.url({ protocol: /^https$/ }).refine(value => {
  const url = new URL(value)
  return url.username === '' && url.password === '' && url.search === '' && url.hash === ''
}, 'Recipe repositories must be HTTPS URLs without credentials, query strings, or fragments.')

/**
 * Reviewed recipe manifest.
 *
 * The image fingerprint is an exact compatibility pin: the environment is built
 * against, and only runs on, the system libraries of that image. Source and
 * installer versions are pinned so a revision always installs the same inputs.
 */
export const SeedRecipeManifestSchema = z
  .object({
    schema_version: z.literal(SEED_RECIPE_SCHEMA_VERSION),
    name: CapsuleBlueprintIdentifierSchema,
    revision: SeedRecipeRevisionSchema,
    platform: z
      .object({
        architecture: SeedRecipeArchitectureSchema,
        image_fingerprint: CapsuleRootfsImageFingerprintSchema,
      })
      .strict(),
    source: z
      .object({
        repository: RepositorySchema,
        commit: z.string().regex(/^[a-f0-9]{40}$/, 'Recipe source commits must be full lowercase Git SHA-1 hashes.'),
      })
      .strict(),
    uv: z
      .object({
        version: z.string().regex(/^\d+\.\d+\.\d+$/, 'Recipe uv versions must be exact releases.'),
        sha256: z.string().regex(/^[a-f0-9]{64}$/, 'Recipe uv checksums must be lowercase SHA-256 hex.'),
      })
      .strict(),
    timeout_seconds: z.number().int().positive().max(86_400),
  })
  .strict()

/**
 * Recipe files are text, digested and persisted verbatim. An enum-keyed record
 * requires every file to be present.
 */
export const SeedRecipeFilesSchema = z.record(
  z.enum(SeedRecipeFileNames),
  z.string().min(1).refine(value => !value.includes('\0'), 'Recipe files cannot contain NUL characters.'),
)

export const SeedRecipeReferenceSchema = z
  .object({
    name: CapsuleBlueprintIdentifierSchema,
    revision: SeedRecipeRevisionSchema,
    digest: SeedRecipeDigestSchema,
  })
  .strict()

/**
 * A Blueprint's recipe requirement: the reviewed recipe identity and the
 * managed volume it installs into.
 */
export const SeedRecipeRequirementSchema = SeedRecipeReferenceSchema.extend({
  volume: CapsuleBlueprintIdentifierSchema,
}).strict()

export type SeedRecipeArchitecture = z.infer<typeof SeedRecipeArchitectureSchema>
export type SeedRecipeDigest = z.infer<typeof SeedRecipeDigestSchema>
export type SeedRecipeManifest = z.infer<typeof SeedRecipeManifestSchema>
export type SeedRecipeFiles = z.infer<typeof SeedRecipeFilesSchema>
export type SeedRecipeReference = z.infer<typeof SeedRecipeReferenceSchema>
export type SeedRecipeRequirement = z.infer<typeof SeedRecipeRequirementSchema>

export interface SeedRecipeBundle {
  digest: SeedRecipeDigest
  manifest: SeedRecipeManifest
  files: SeedRecipeFiles
}
