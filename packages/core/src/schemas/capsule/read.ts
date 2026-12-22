import { z } from 'zod'
import { CapsuleBlueprintReferenceSchema } from '../blueprint/catalog'
import { CapsuleBlueprintAbsolutePathSchema, CapsuleBlueprintIdentifierSchema } from '../blueprint/provision'
import { CapsuleFailureSchema } from './failure'
import { CapsuleOperationStatus, CapsuleOperationSummarySchema } from './operations'
import { CapsulePreviewStatusSchema, CapsulePreviewTimestampSchema } from './preview'
import { CapsuleRootfsImageFingerprintSchema } from './rootfs'
import { CapsuleStateSchema } from './state'

/**
 * The capsule's current operation, if any. Terminal operations belong to
 * activity history instead.
 */
export const CapsuleCurrentOperationSchema = CapsuleOperationSummarySchema.extend({
  status: z.enum([CapsuleOperationStatus.ACCEPTED, CapsuleOperationStatus.RUNNING]),
}).strict()

/**
 * The capsule's most recent terminal operation. Its failure is the sanitized
 * operation projection; raw provider diagnostics remain server-side.
 */
export const CapsuleTerminalOperationSchema = CapsuleOperationSummarySchema.extend({
  status: z.enum([
    CapsuleOperationStatus.COMPLETED,
    CapsuleOperationStatus.FAILED,
    CapsuleOperationStatus.CLEANUP_REQUIRED,
  ]),
}).strict()

/**
 * Historical GPU requirement only.
 *
 * DeviceCount counts the GPUs the pinned Blueprint's accelerator requests. It
 * does not count physical GPUs or prove allocation, availability, or health.
 */
export const CapsuleGpuDeclarationSchema = z
  .object({
    configured: z.boolean(),
    deviceCount: z.number().int().nonnegative(),
  })
  .strict()
  .superRefine((gpu, context) => {
    if (gpu.configured !== gpu.deviceCount > 0) {
      context.addIssue({
        code: 'custom',
        path: ['configured'],
        message: 'GPU configuration must agree with the number of requested GPUs.',
      })
    }
  })

const CapsuleStorageBoundaryFieldsSchema = z
  .object({
    name: CapsuleBlueprintIdentifierSchema,
    mountPath: CapsuleBlueprintAbsolutePathSchema,
    readonly: z.boolean(),
  })
  .strict()

/**
 * Declared storage boundaries derived from the capsule's Blueprint pin.
 *
 * MountPath is a path inside the capsule, never a host path. These declarations
 * do not prove live mount health or provider availability. A read-only clone is
 * a read-only baseline clone, not a live shared model vault.
 */
export const CapsuleStorageBoundarySchema = z.discriminatedUnion('kind', [
  CapsuleStorageBoundaryFieldsSchema.extend({
    kind: z.literal('clone'),
    versioning: z.literal('versioned'),
  }).strict(),
  CapsuleStorageBoundaryFieldsSchema.extend({
    kind: z.literal('empty'),
    versioning: z.enum(['versioned', 'unversioned']),
  }).strict(),
  CapsuleStorageBoundaryFieldsSchema.extend({
    kind: z.literal('bind'),
    versioning: z.literal('external'),
  }).strict(),
])

/**
 * Allowlisted capsule anatomy from the immutable Blueprint and rootfs pins.
 *
 * Full Blueprint configuration, image project and alias, device configuration,
 * storage provider identities, and host paths remain private.
 */
export const CapsulePinnedManifestSchema = z
  .object({
    blueprint: CapsuleBlueprintReferenceSchema,
    rootfsImageFingerprint: CapsuleRootfsImageFingerprintSchema,
    cpu: z.string().trim().min(1),
    memory: z.string().trim().min(1),
    gpu: CapsuleGpuDeclarationSchema,
    applicationCount: z.number().int().nonnegative(),
    storageBoundaries: z.array(CapsuleStorageBoundarySchema),
  })
  .strict()

function isPublicPreviewUrl(value: string): boolean {
  if (value.trim() !== value || /[\u0000-\u0020\u007f\\]/.test(value)) {
    return false
  }
  try {
    const url = new URL(value)
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      value.startsWith(`${url.protocol}//`) &&
      url.hostname !== '' &&
      url.username === '' &&
      url.password === '' &&
      url.search === '' &&
      url.hash === ''
    )
  } catch {
    return false
  }
}

/**
 * Explicit browser URL issued by the Worker, never derived by Vue.
 *
 * This validates URL shape only. Worker construction must bind the configured
 * public scheme and port to the validated durable preview host and a safe
 * pinned application entrypoint.
 */
export const CapsulePreviewUrlSchema = z.string().refine(isPublicPreviewUrl, {
  message: 'Preview URLs must be absolute HTTP(S) URLs without credentials, query, fragment, or unsafe characters.',
})

/**
 * Reduced preview projection for capsule reads.
 *
 * Active status requires Worker-verified application provenance, positive
 * upstream and route evidence, and agreement with current configuration. Schema
 * validation alone cannot establish those facts.
 *
 * An active preview may have no URL while lifecycle, runtime, or withdrawal
 * state makes it ineligible to open. Its persisted routing status is preserved
 * rather than replaced with an invented transition.
 *
 * Non-active previews may retain a historical verification timestamp, but never
 * expose an openable URL. Degraded and cleanup-required previews carry their
 * catalog failure.
 */
export const CapsulePreviewSchema = z
  .object({
    id: z.uuid(),
    applicationName: CapsuleBlueprintIdentifierSchema,
    status: CapsulePreviewStatusSchema,
    verifiedAt: CapsulePreviewTimestampSchema.nullable(),
    previewUrl: CapsulePreviewUrlSchema.nullable(),
    failure: CapsuleFailureSchema.nullable(),
  })
  .strict()
  .superRefine((preview, context) => {
    if (preview.status === 'active') {
      if (preview.verifiedAt === null) {
        context.addIssue({
          code: 'custom',
          path: ['verifiedAt'],
          message: 'An active preview requires a verification timestamp.',
        })
      }
      return
    }
    if (preview.previewUrl !== null) {
      context.addIssue({
        code: 'custom',
        path: ['previewUrl'],
        message: 'Only an active verified preview may expose a browser URL.',
      })
    }
  })

/**
 * One owned capsule in the unpaginated demo index.
 *
 * Destroyed capsules remain visible. Lifecycle, runtime, preview, `operation`
 * (the nonterminal fence holder), and `outcome` (the last terminal operation)
 * remain separate rather than implying a combined status. An empty preview
 * array means no preview records exist, not that verification failed.
 *
 * `runtimeFailure` is present only while the runtime is in error. It lives here
 * rather than on capsule state because that state also forms the event payload.
 */
export const CapsuleSummarySchema = z
  .object({
    capsule: CapsuleStateSchema,
    runtimeFailure: CapsuleFailureSchema.nullable(),
    previews: z.array(CapsulePreviewSchema),
    operation: CapsuleCurrentOperationSchema.nullable(),
    outcome: CapsuleTerminalOperationSchema.nullable(),
  })
  .strict()

export const CapsuleListOutputSchema = z.array(CapsuleSummarySchema)

export const CapsuleDetailSchema = CapsuleSummarySchema.extend({
  manifest: CapsulePinnedManifestSchema,
}).strict()

export type CapsuleCurrentOperation = z.infer<typeof CapsuleCurrentOperationSchema>
export type CapsuleTerminalOperation = z.infer<typeof CapsuleTerminalOperationSchema>
export type CapsuleGpuDeclaration = z.infer<typeof CapsuleGpuDeclarationSchema>
export type CapsuleStorageBoundary = z.infer<typeof CapsuleStorageBoundarySchema>
export type CapsulePinnedManifest = z.infer<typeof CapsulePinnedManifestSchema>
export type CapsulePreviewUrl = z.infer<typeof CapsulePreviewUrlSchema>
export type CapsulePreview = z.infer<typeof CapsulePreviewSchema>
export type CapsuleSummary = z.infer<typeof CapsuleSummarySchema>
export type CapsuleListOutput = z.infer<typeof CapsuleListOutputSchema>
export type CapsuleDetail = z.infer<typeof CapsuleDetailSchema>
