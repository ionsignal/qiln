import { z } from 'zod'

export const DEFAULT_CAPSULE_BLUEPRINT_NAME = 'comfyui-capsule'

export const CapsuleBlueprintDigestSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/, {
  message: "Capsule blueprint digests must use the format 'sha256:<64 lowercase hex characters>'.",
})

export const CapsuleBlueprintReferenceSchema = z
  .object({
    schemaVersion: z.literal(1),
    name: z.string(),
    digest: CapsuleBlueprintDigestSchema,
  })
  .strict()

/**
 * Client-safe blueprint catalog item.
 *
 * Requirements are declarations only. They do not prove physical GPU
 * availability or that a recipe installation is already published. Full
 * provisioning and restoration configuration remains server-side.
 */
export const CapsuleBlueprintManifestItemSchema = z
  .object({
    name: z.string(),
    displayName: z.string(),
    description: z.string(),
    digest: CapsuleBlueprintDigestSchema,
    gpuCount: z.number().int().nonnegative(),
    recipe: z
      .object({
        name: z.string(),
        revision: z.number().int().positive(),
      })
      .strict()
      .nullable(),
  })
  .strict()

export const CapsuleBlueprintManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    catalogDigest: CapsuleBlueprintDigestSchema,
    blueprints: z.array(CapsuleBlueprintManifestItemSchema),
  })
  .strict()

export type CapsuleBlueprintDigest = z.infer<typeof CapsuleBlueprintDigestSchema>
export type CapsuleBlueprintReference = z.infer<typeof CapsuleBlueprintReferenceSchema>
export type CapsuleBlueprintManifestItem = z.infer<typeof CapsuleBlueprintManifestItemSchema>
export type CapsuleBlueprintManifest = z.infer<typeof CapsuleBlueprintManifestSchema>
