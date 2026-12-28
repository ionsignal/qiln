import { parse } from 'yaml'
import {
  SeedRecipeDigestSchema,
  SeedRecipeFilesSchema,
  SeedRecipeManifestSchema,
  type SeedRecipeBundle,
  type SeedRecipeManifest,
  type SeedRecipeReference,
} from '../schemas/seed/recipe'
import { digestCanonicalJsonValue } from './canonical'
import { GlobalError, GlobalErrorCode } from '../errors'
import { deepFreeze, detailsFromUnknown, validationDetails } from '../utils/value'

/**
 * Parses `recipe.yaml` alone. Execution authority requires the complete bundle;
 * this also serves reads that only need the accepted manifest.
 */
export function parseSeedRecipeManifest(text: string): SeedRecipeManifest {
  let value: unknown
  try {
    value = parse(text)
  } catch (error: unknown) {
    throw new GlobalError('Seed recipe manifest is not valid YAML.', GlobalErrorCode.BAD_REQUEST, {
      error: detailsFromUnknown(error),
    })
  }
  const manifest = SeedRecipeManifestSchema.safeParse(value)
  if (!manifest.success) {
    throw new GlobalError(
      'Seed recipe manifest failed validation.',
      GlobalErrorCode.BAD_REQUEST,
      validationDetails(manifest.error),
    )
  }
  return manifest.data
}

/**
 * Digests every recipe file verbatim, so the reviewed digest binds the
 * installation script and dependency lock as well as the manifest.
 */
export function createSeedRecipeBundle(value: unknown): SeedRecipeBundle {
  const files = SeedRecipeFilesSchema.safeParse(value)
  if (!files.success) {
    throw new GlobalError(
      'Seed recipe files failed validation.',
      GlobalErrorCode.BAD_REQUEST,
      validationDetails(files.error),
    )
  }
  const digest = SeedRecipeDigestSchema.parse(
    digestCanonicalJsonValue({ schemaVersion: 1, files: files.data }, { context: 'seed recipe bundle' }),
  )
  return deepFreeze({
    digest,
    manifest: parseSeedRecipeManifest(files.data['recipe.yaml']),
    files: files.data,
  })
}

/**
 * Proves recipe files match a reviewed reference. The message carries both
 * digests, so authors can pin a newly reviewed revision from a boot log alone.
 */
export function verifySeedRecipeBundle(value: unknown, reference: SeedRecipeReference): SeedRecipeBundle {
  const bundle = createSeedRecipeBundle(value)
  const { name, revision } = bundle.manifest
  if (name !== reference.name || revision !== reference.revision || bundle.digest !== reference.digest) {
    throw new GlobalError(
      `Seed recipe '${reference.name}' does not match its reviewed reference. Expected digest ${reference.digest}, actual ${bundle.digest}.`,
      GlobalErrorCode.CONFLICT,
      {
        expected: { name: reference.name, revision: reference.revision, digest: reference.digest },
        actual: { name, revision, digest: bundle.digest },
      },
    )
  }
  return bundle
}
