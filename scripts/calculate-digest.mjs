import path from 'node:path'
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from 'node:fs'
import { CapsuleBlueprintIdentifierSchema, SeedRecipeFileNames, createSeedRecipeBundle } from '@qiln/core/server'

const MAX_RECIPE_FILE_BYTES = 4 * 1024 * 1024

/**
 * Calculates a recipe digest using the same Core contract as the Worker.
 *
 * Build Core first: npm run build -w @qiln/core
 * Usage: npm run recipe:digest -- comfyui 1
 *
 * This is an authoring utility only. It never modifies a Blueprint, approves
 * changed recipe contents, imports an image or contacts a running Worker.
 */
function readRecipeFile(directory, filename) {
  const file = openSync(path.join(directory, filename), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const metadata = fstatSync(file)
    if (!metadata.isFile() || metadata.size === 0 || metadata.size > MAX_RECIPE_FILE_BYTES) {
      throw new Error(`Invalid recipe file '${filename}'. Expected a non-empty regular file of at most 4 MiB.`)
    }
    const content = readFileSync(file)
    if (content.byteLength !== metadata.size) {
      throw new Error(`Recipe file '${filename}' changed while it was being read.`)
    }
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(content)
  } finally {
    closeSync(file)
  }
}

function main() {
  const [recipe, revision, ...extra] = process.argv.slice(2)
  if (!recipe || extra.length > 0) {
    throw new Error('Usage: node scripts/calculate-digest.mjs <name> [revision]')
  }
  const name = CapsuleBlueprintIdentifierSchema.parse(recipe)
  const directory = path.resolve(import.meta.dirname, '../catalog/recipes', name)
  if (!lstatSync(directory).isDirectory()) {
    throw new Error(`Recipe '${name}' must be a regular catalog directory.`)
  }
  const files = Object.fromEntries(SeedRecipeFileNames.map(file => [file, readRecipeFile(directory, file)]))
  const { manifest, digest } = createSeedRecipeBundle(files)
  if (manifest.name !== name) {
    throw new Error(`Recipe directory '${name}' does not match manifest name '${manifest.name}'.`)
  }
  if (revision !== undefined && String(manifest.revision) !== revision) {
    throw new Error(`Expected recipe revision '${revision}', found '${manifest.revision}'.`)
  }
  console.log(digest)
}

try {
  main()
} catch (error) {
  console.error(`[Recipe] ${error instanceof Error ? error.message : 'Failed to calculate recipe digest.'}`)
  process.exitCode = 1
}
