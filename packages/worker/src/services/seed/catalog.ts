import path from 'node:path'
import { open } from 'node:fs/promises'
import { constants } from 'node:fs'
import {
  SeedRecipeFileNames,
  SeedRecipeReferenceSchema,
  verifySeedRecipeBundle,
  type CapsuleBlueprint,
  type SeedRecipeBundle,
  type SeedRecipeFileName,
  type SeedRecipeReference,
} from '@qiln/core/server'
import { IncusError } from '../../errors'

const MAX_RECIPE_FILE_BYTES = 4 * 1024 * 1024

/**
 * Reads reviewed seed recipes from the catalog on demand.
 *
 * Only recipes that loaded Blueprints require are ever read, so a host without
 * recipe-backed Blueprints still starts. Recipe names are Blueprint identifiers
 * and cannot traverse outside the catalog.
 */
export class SeedRecipeCatalog {
  constructor(private readonly directory: string) {}

  /**
   * Proves every loaded Blueprint's recipe requirement matches the catalog, so
   * a stale pin fails at boot instead of at the first create.
   */
  public async verify(blueprints: readonly CapsuleBlueprint[]): Promise<void> {
    for (const { recipe } of blueprints) {
      if (recipe) {
        await this.resolve(recipe)
      }
    }
  }

  public async resolve(reference: SeedRecipeReference): Promise<SeedRecipeBundle> {
    const reviewed = SeedRecipeReferenceSchema.parse({
      name: reference.name,
      revision: reference.revision,
      digest: reference.digest,
    })
    const files = await Promise.all(
      SeedRecipeFileNames.map(async file => [file, await this.read(reviewed.name, file)] as const),
    )
    return verifySeedRecipeBundle(Object.fromEntries(files), reviewed)
  }

  private async read(recipe: string, file: SeedRecipeFileName): Promise<string> {
    const filename = path.join(this.directory, recipe, file)
    const handle = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => {
      throw new IncusError(`Seed recipe '${recipe}' is not available in the catalog.`, 'NOT_FOUND', {
        recipe,
        file,
      })
    })
    try {
      const metadata = await handle.stat()
      if (!metadata.isFile() || metadata.size === 0 || metadata.size > MAX_RECIPE_FILE_BYTES) {
        throw new IncusError(`Seed recipe '${recipe}' contains an invalid file.`, 'VALIDATION_ERROR', {
          recipe,
          file,
          maxBytes: MAX_RECIPE_FILE_BYTES,
        })
      }
      const content = await handle.readFile()
      if (content.byteLength !== metadata.size) {
        throw new IncusError(`Seed recipe '${recipe}' changed while it was being read.`, 'CONFLICT', {
          recipe,
          file,
        })
      }
      try {
        return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(content)
      } catch {
        throw new IncusError(`Seed recipe '${recipe}' contains invalid UTF-8.`, 'VALIDATION_ERROR', {
          recipe,
          file,
        })
      }
    } finally {
      await handle.close()
    }
  }
}
