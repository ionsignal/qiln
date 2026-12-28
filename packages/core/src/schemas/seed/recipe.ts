import { z } from 'zod'
import { CapsuleBlueprintIdentifierSchema } from '../blueprint/provision'
import {
  classifyAbsolutePosixPathRelationship,
  containsPosixPathSegment,
  isCanonicalRelativePosixPath,
} from '../posix'

export const SEED_RECIPE_SCHEMA_VERSION = 1 as const

const PRIMARY_DESTINATION = '.'
const RESERVED_SEGMENTS = ['.git', '.venv', '.qiln'] as const

/**
 * A recipe is exactly these files. `install.sh` is the application-specific
 * entrypoint, and dependency resolution belongs to `uv.lock` at authoring time,
 * never to installation.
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

const DestinationSchema = z
  .string()
  .refine(
    value => isCanonicalRelativePosixPath(value, true) && !/[\u0000-\u001f\u007f\\]/.test(value),
    'Recipe destinations must be canonical relative POSIX paths without control characters or backslashes.',
  )
  .refine(
    value => !RESERVED_SEGMENTS.some(segment => containsPosixPathSegment(value, segment)),
    `Recipe destinations cannot contain the reserved names ${RESERVED_SEGMENTS.join(', ')}.`,
  )

/**
 * One pinned repository and its location relative to the application volume.
 */
export const SeedRecipeSourceSchema = z
  .object({
    name: CapsuleBlueprintIdentifierSchema,
    repository: RepositorySchema,
    commit: z.string().regex(/^[a-f0-9]{40}$/, 'Recipe source commits must be full lowercase Git SHA-1 hashes.'),
    destination: DestinationSchema,
  })
  .strict()

/**
 * Sources are checked out in declaration order. The primary repository comes
 * first and owns the volume root, so only additional sources are compared for
 * overlap. The checkout helper separately validates the guest filesystem.
 */
const SourcesSchema = z
  .array(SeedRecipeSourceSchema)
  .min(1)
  .superRefine((sources, context) => {
    const names = new Set<string>()
    sources.forEach(({ name, destination }, index) => {
      if (names.has(name)) {
        context.addIssue({
          code: 'custom',
          path: [index, 'name'],
          message: `Duplicate recipe source name '${name}'.`,
        })
      }
      names.add(name)
      if ((index === 0) !== (destination === PRIMARY_DESTINATION)) {
        context.addIssue({
          code: 'custom',
          path: [index, 'destination'],
          message: `The first recipe source, and no other, must target '${PRIMARY_DESTINATION}'.`,
        })
        return
      }
      const overlapping = sources
        .slice(1, index)
        .find(other => classifyAbsolutePosixPathRelationship(`/${other.destination}`, `/${destination}`) !== 'disjoint')
      if (overlapping) {
        context.addIssue({
          code: 'custom',
          path: [index, 'destination'],
          message: `Recipe sources '${overlapping.name}' and '${name}' must have disjoint destinations.`,
        })
      }
    })
  })

/**
 * Reviewed recipe manifest.
 *
 * A recipe declares only its architecture. The Worker resolves the Blueprint
 * image alias at acceptance, and the resolved fingerprint enters the seed build
 * identity, so every image builds and caches its own installation. Source and
 * installer versions are pinned so a revision always installs the same inputs.
 *
 * `timeout_seconds` is one budget shared by every checkout and `install.sh`.
 */
export const SeedRecipeManifestSchema = z
  .object({
    schema_version: z.literal(SEED_RECIPE_SCHEMA_VERSION),
    name: CapsuleBlueprintIdentifierSchema,
    revision: SeedRecipeRevisionSchema,
    platform: z
      .object({
        architecture: SeedRecipeArchitectureSchema,
      })
      .strict(),
    sources: SourcesSchema,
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
export type SeedRecipeSource = z.infer<typeof SeedRecipeSourceSchema>
export type SeedRecipeManifest = z.infer<typeof SeedRecipeManifestSchema>
export type SeedRecipeFiles = z.infer<typeof SeedRecipeFilesSchema>
export type SeedRecipeReference = z.infer<typeof SeedRecipeReferenceSchema>
export type SeedRecipeRequirement = z.infer<typeof SeedRecipeRequirementSchema>

export interface SeedRecipeBundle {
  digest: SeedRecipeDigest
  manifest: SeedRecipeManifest
  files: SeedRecipeFiles
}
