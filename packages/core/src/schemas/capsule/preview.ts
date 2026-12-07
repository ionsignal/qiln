import { z } from 'zod'
import { CapsuleBlueprintApplicationSchema } from '../blueprint/application'
import { CapsuleBlueprintReferenceSchema } from '../blueprint/catalog'

export const CAPSULE_ROUTE_APPLICATION_PIN_SCHEMA_VERSION = 1 as const

const ROUTE_HOST_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

function isCanonicalRouteHost(value: string): boolean {
  if (value.length < 3 || value.length > 253 || value !== value.toLowerCase() || value.endsWith('.')) {
    return false
  }
  const labels = value.split('.')
  return labels.length >= 2 && labels.every(label => ROUTE_HOST_LABEL_PATTERN.test(label))
}

export const CapsuleRouteHostSchema = z.string().refine(isCanonicalRouteHost, {
  message: 'Route hosts must be canonical lowercase DNS names with at least two labels and no trailing dot.',
})

export const CapsulePreviewTimestampSchema = z.string().datetime({ offset: true })

export const CapsuleRouteApplicationDigestSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/, {
  message: "Route application digests must use the format 'sha256:<64 lowercase hex characters>'.",
})

export const CapsuleRouteApplicationPinBodySchema = z
  .object({
    schemaVersion: z.literal(CAPSULE_ROUTE_APPLICATION_PIN_SCHEMA_VERSION),
    blueprint: CapsuleBlueprintReferenceSchema,
    application: CapsuleBlueprintApplicationSchema,
  })
  .strict()
  .superRefine((pin, context) => {
    if (pin.application.exposure !== 'proxy') {
      context.addIssue({
        code: 'custom',
        path: ['application', 'exposure'],
        message: `Application '${pin.application.name}' is internal and cannot be pinned as a route target.`,
      })
    }
  })

export const CapsuleRouteApplicationPinSchema = CapsuleRouteApplicationPinBodySchema.safeExtend({
  digest: CapsuleRouteApplicationDigestSchema,
}).strict()

export const CapsuleRouteConfigurationDigestSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/, {
  message: "Route provider configuration digests must use the format 'sha256:<64 lowercase hex characters>'.",
})

export const CapsuleRouteVerificationEvidenceSchema = z
  .object({
    configurationDigest: CapsuleRouteConfigurationDigestSchema,
    upstreamVerified: z.boolean(),
    routeVerified: z.boolean(),
    verifiedAt: CapsulePreviewTimestampSchema,
  })
  .strict()

export const CapsulePreviewStatus = {
  INACTIVE: 'inactive',
  APPLYING: 'applying',
  VERIFYING: 'verifying',
  ACTIVE: 'active',
  DEGRADED: 'degraded',
  REMOVING: 'removing',
  CLEANUP_REQUIRED: 'cleanup_required',
} as const

export type CapsulePreviewStatus = (typeof CapsulePreviewStatus)[keyof typeof CapsulePreviewStatus]

export const CapsulePreviewStatusValues = [
  CapsulePreviewStatus.INACTIVE,
  CapsulePreviewStatus.APPLYING,
  CapsulePreviewStatus.VERIFYING,
  CapsulePreviewStatus.ACTIVE,
  CapsulePreviewStatus.DEGRADED,
  CapsulePreviewStatus.REMOVING,
  CapsulePreviewStatus.CLEANUP_REQUIRED,
] as const

export const CapsulePreviewStatusSchema = z.enum(CapsulePreviewStatusValues)

export const CapsulePreviewRouteIdSchema = z
  .string()
  .min(14)
  .max(128)
  .regex(
    /^qiln-preview-[a-z0-9](?:[a-z0-9-]{0,113}[a-z0-9])?$/,
    'Preview route IDs must use the Qiln-managed preview route namespace.',
  )

export type CapsuleRouteHost = z.infer<typeof CapsuleRouteHostSchema>
export type CapsuleRouteApplicationDigest = z.infer<typeof CapsuleRouteApplicationDigestSchema>
export type CapsuleRouteApplicationPinBody = z.infer<typeof CapsuleRouteApplicationPinBodySchema>
export type CapsuleRouteApplicationPin = z.infer<typeof CapsuleRouteApplicationPinSchema>
export type CapsuleRouteConfigurationDigest = z.infer<typeof CapsuleRouteConfigurationDigestSchema>
export type CapsuleRouteVerificationEvidence = z.infer<typeof CapsuleRouteVerificationEvidenceSchema>
export type CapsulePreviewRouteId = z.infer<typeof CapsulePreviewRouteIdSchema>
