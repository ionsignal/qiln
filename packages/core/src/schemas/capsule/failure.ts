import { z } from 'zod'

/**
 * Public failure vocabulary, scoped by the domain that records it.
 *
 * Each persisted failure column is typed with its domain's codes, so the Worker
 * can record only allowlisted values. Submission codes are never persisted;
 * they accompany a rejected request. Messages and guidance belong to the
 * server-side projection. Technical codes, raw messages, and provider
 * diagnostics never leave server-only failure details.
 */
export const CapsuleOperationFailureCodeValues = [
  'OPERATION_FAILED',
  'OPERATION_CLEANUP_REQUIRED',
  'OPERATION_ABANDONED',
  'RECIPE_INSTALLATION_FAILED',
  'SEED_UNAVAILABLE',
  'SOURCE_CHANGED',
] as const

export const CapsuleRuntimeFailureCodeValues = [
  'RUNTIME_MISSING',
  'RUNTIME_STATE_UNSUPPORTED',
  'RUNTIME_OBSERVATION_UNAVAILABLE',
] as const

export const CapsulePreviewFailureCodeValues = [
  'PREVIEW_VERIFICATION_FAILED',
  'PREVIEW_ROUTE_REJECTED',
  'PREVIEW_CLEANUP_REQUIRED',
] as const

export const CapsuleSubmissionFailureCodeValues = [
  'CAPSULE_NAME_TAKEN',
  'GPU_UNAVAILABLE',
  'STORAGE_UNAVAILABLE',
] as const

export const CapsuleFailureCodeValues = [
  ...CapsuleOperationFailureCodeValues,
  ...CapsuleRuntimeFailureCodeValues,
  ...CapsulePreviewFailureCodeValues,
  ...CapsuleSubmissionFailureCodeValues,
] as const

export const CapsuleFailureCodeSchema = z.enum(CapsuleFailureCodeValues)

/**
 * Client-safe failure. `guidance` describes the next useful action when one
 * exists.
 */
export const CapsuleFailureSchema = z
  .object({
    code: CapsuleFailureCodeSchema,
    message: z.string(),
    guidance: z.string().nullable(),
    occurredAt: z.string().datetime({ offset: true }),
  })
  .strict()

export type CapsuleOperationFailureCode = (typeof CapsuleOperationFailureCodeValues)[number]
export type CapsuleRuntimeFailureCode = (typeof CapsuleRuntimeFailureCodeValues)[number]
export type CapsulePreviewFailureCode = (typeof CapsulePreviewFailureCodeValues)[number]
export type CapsuleSubmissionFailureCode = (typeof CapsuleSubmissionFailureCodeValues)[number]
export type CapsuleFailureCode = z.infer<typeof CapsuleFailureCodeSchema>
export type CapsuleFailure = z.infer<typeof CapsuleFailureSchema>
