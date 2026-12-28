import type { SeedRecipeManifest, SeedRecipeSource } from '@qiln/core/server'

export const RecipeStepKey = {
  STAGE: 'stage_recipe',
  BOOT: 'boot_installation',
  READINESS: 'wait_for_readiness',
  INSTALL: 'install_application',
  SHUTDOWN: 'shutdown_installation',
  PUBLISH: 'publish_seed',
} as const

export type RecipeStepKey = (typeof RecipeStepKey)[keyof typeof RecipeStepKey] | `checkout:${string}`

export interface RecipeStep {
  key: RecipeStepKey
  source: SeedRecipeSource | null
}

export function checkoutSteps({ sources }: SeedRecipeManifest) {
  return sources.map(source => ({ key: `checkout:${source.name}` as const, source }))
}

/**
 * The complete installation in execution order. Keys identify the builder's
 * accounting rows, and progress reads rebuild this list from the accepted
 * manifest to order those rows and name the phases that have not started.
 */
export function recipeSteps(manifest: SeedRecipeManifest): RecipeStep[] {
  const { STAGE, BOOT, READINESS, INSTALL, SHUTDOWN, PUBLISH } = RecipeStepKey
  return [
    ...[STAGE, BOOT, READINESS].map(key => ({ key, source: null })),
    ...checkoutSteps(manifest),
    ...[INSTALL, SHUTDOWN, PUBLISH].map(key => ({ key, source: null })),
  ]
}
