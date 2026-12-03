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

export const CapsuleRouteConfigurationKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .refine(value => !/[\u0000-\u001f\u007f]/.test(value), {
    message: 'Route provider configuration keys cannot contain control characters.',
  })

export const CapsuleRouteVerificationEvidenceSchema = z
  .object({
    configurationDigest: CapsuleRouteConfigurationDigestSchema,
    upstreamVerified: z.boolean(),
    routeVerified: z.boolean(),
    verifiedAt: CapsulePreviewTimestampSchema,
  })
  .strict()

export const CapsuleBranchPreviewStatus = {
  INACTIVE: 'inactive',
  APPLYING: 'applying',
  VERIFYING: 'verifying',
  ACTIVE: 'active',
  DEGRADED: 'degraded',
  REMOVING: 'removing',
  CLEANUP_REQUIRED: 'cleanup_required',
} as const

export type CapsuleBranchPreviewStatus = (typeof CapsuleBranchPreviewStatus)[keyof typeof CapsuleBranchPreviewStatus]

export const CapsuleBranchPreviewStatusValues = [
  CapsuleBranchPreviewStatus.INACTIVE,
  CapsuleBranchPreviewStatus.APPLYING,
  CapsuleBranchPreviewStatus.VERIFYING,
  CapsuleBranchPreviewStatus.ACTIVE,
  CapsuleBranchPreviewStatus.DEGRADED,
  CapsuleBranchPreviewStatus.REMOVING,
  CapsuleBranchPreviewStatus.CLEANUP_REQUIRED,
] as const

export const CapsuleBranchPreviewStatusSchema = z.enum(CapsuleBranchPreviewStatusValues)

export const CapsuleBranchPreviewRouteIdSchema = z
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
export type CapsuleRouteConfigurationKey = z.infer<typeof CapsuleRouteConfigurationKeySchema>
export type CapsuleRouteVerificationEvidence = z.infer<typeof CapsuleRouteVerificationEvidenceSchema>
export type CapsuleBranchPreviewRouteId = z.infer<typeof CapsuleBranchPreviewRouteIdSchema>