import path from 'node:path'
import { readFile } from 'node:fs/promises'
import {
  SeedRecipeFileNames,
  detailsFromUnknown,
  verifySeedRecipeBundle,
  type SeedRecipeBundle,
  type SeedRecipeReference,
} from '@qiln/core/server'
import { IncusError } from '../../errors'

const MAX_RECIPE_FILE_BYTES = 4 * 1024 * 1024

/**
 * Reads reviewed seed recipes from the catalog on demand.
 *
 * Nothing is loaded at startup, so a host without recipes still starts. Recipe
 * names are Blueprint identifiers and cannot traverse outside the catalog.
 */
export class SeedRecipeCatalog {
  constructor(private readonly directory: string) {}

  public async resolve(reference: SeedRecipeReference): Promise<SeedRecipeBundle> {
    const files = await Promise.all(
      SeedRecipeFileNames.map(async file => [file, await this.read(reference.name, file)] as const),
    )
    return verifySeedRecipeBundle(Object.fromEntries(files), reference)
  }

  private async read(recipe: string, file: string): Promise<string> {
    let content: Buffer
    try {
      content = await readFile(path.join(this.directory, recipe, file))
    } catch (error: unknown) {
      throw new IncusError(`Seed recipe '${recipe}' is not available in the catalog.`, 'NOT_FOUND', {
        recipe,
        file,
        error: detailsFromUnknown(error),
      })
    }
    if (content.byteLength > MAX_RECIPE_FILE_BYTES) {
      throw new IncusError(`Seed recipe '${recipe}' file '${file}' exceeds the size limit.`, 'VALIDATION_ERROR', {
        recipe,
        file,
        maxBytes: MAX_RECIPE_FILE_BYTES,
      })
    }
    return content.toString('utf8')
  }
}
