import { z } from 'zod'
import { CapsuleBlueprintIdentifierSchema } from '../blueprint/provision'
import { CapsuleSeedRoleSchema, SeedBuildStatusSchema } from '../seed/build'
import { CapsuleActorReferenceSchema } from './actor'
import { CapsuleFailureSchema } from './failure'
import { CapsuleNameSchema } from './state'

/**
 * Durable control-plane mutation types for a capsule.
 */
export const CapsuleOperationType = {
  CREATE: 'create',
  DESTROY: 'destroy',
  SNAPSHOT_CREATE: 'snapshot_create',
  START: 'start',
  STOP: 'stop',
} as const

export type CapsuleOperationTypeValue = (typeof CapsuleOperationType)[keyof typeof CapsuleOperationType]

export const CapsuleOperationTypeValues = [
  CapsuleOperationType.CREATE,
  CapsuleOperationType.DESTROY,
  CapsuleOperationType.SNAPSHOT_CREATE,
  CapsuleOperationType.START,
  CapsuleOperationType.STOP,
] as const

export const CapsuleOperationTypeSchema = z.enum(CapsuleOperationTypeValues)

/**
 * Durable execution state for one capsule control-plane operation.
 */
export const CapsuleOperationStatus = {
  ACCEPTED: 'accepted',
  RUNNING: 'running',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CLEANUP_REQUIRED: 'cleanup_required',
} as const

export type CapsuleOperationStatusValue = (typeof CapsuleOperationStatus)[keyof typeof CapsuleOperationStatus]

export const CapsuleOperationStatusValues = [
  CapsuleOperationStatus.ACCEPTED,
  CapsuleOperationStatus.RUNNING,
  CapsuleOperationStatus.COMPLETED,
  CapsuleOperationStatus.FAILED,
  CapsuleOperationStatus.CLEANUP_REQUIRED,
] as const

export const CapsuleOperationStatusSchema = z.enum(CapsuleOperationStatusValues)

/**
 * The statuses that hold the capsule-wide mutation fence.
 */
export const CapsuleOperationNonterminalStatusValues = [
  CapsuleOperationStatus.ACCEPTED,
  CapsuleOperationStatus.RUNNING,
] as const

export function isNonterminalOperationStatus(status: CapsuleOperationStatusValue): boolean {
  return status === CapsuleOperationStatus.ACCEPTED || status === CapsuleOperationStatus.RUNNING
}

/**
 * Durable inspection state for one inline capsule operation step.
 */
export const CapsuleOperationStepStatus = {
  PENDING: 'pending',
  RUNNING: 'running',
  COMPLETED: 'completed',
  FAILED: 'failed',
} as const

export type CapsuleOperationStepStatusValue =
  (typeof CapsuleOperationStepStatus)[keyof typeof CapsuleOperationStepStatus]

export const CapsuleOperationStepStatusValues = [
  CapsuleOperationStepStatus.PENDING,
  CapsuleOperationStepStatus.RUNNING,
  CapsuleOperationStepStatus.COMPLETED,
  CapsuleOperationStepStatus.FAILED,
] as const

export const CapsuleOperationStepStatusSchema = z.enum(CapsuleOperationStepStatusValues)

export const CapsuleOperationIdempotencyKeySchema = z.uuid()
export const CapsuleOperationRequestHashSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/, {
  message: "Capsule operation request hashes must use the format 'sha256:<64 lowercase hex characters>'.",
})

export const CapsuleOperationTimestampSchema = z.string().datetime({
  offset: true,
})

/**
 * Normal destruction cannot carry force-only audit fields. Force requires an
 * explicit reason and acknowledgement; authenticated actor and administrator
 * checks remain responsibilities of the command and Host boundaries.
 */
export const CapsuleDestroyOptionsSchema = z.discriminatedUnion('force', [
  z
    .object({
      force: z.literal(false),
      reason: z.never().optional(),
      acknowledged: z.never().optional(),
    })
    .strict(),
  z
    .object({
      force: z.literal(true),
      reason: z.string().trim().min(1).max(2_000),
      acknowledged: z.literal(true),
    })
    .strict(),
])

/**
 * Client-safe operation receipt returned by mutation commands.
 */
export const CapsuleOperationReceiptSchema = z
  .object({
    operationId: z.uuid(),
    operationType: CapsuleOperationTypeSchema,
    operationStatus: CapsuleOperationStatusSchema,
    capsuleId: z.uuid(),
    replayed: z.boolean(),
  })
  .strict()

export const CapsuleCreateReceiptSchema = CapsuleOperationReceiptSchema.extend({
  operationType: z.literal(CapsuleOperationType.CREATE),
  name: CapsuleNameSchema,
}).strict()

export const CapsuleDestroyReceiptSchema = CapsuleOperationReceiptSchema.extend({
  operationType: z.literal(CapsuleOperationType.DESTROY),
}).strict()

/**
 * Receipt for durable start acceptance or replay. Delivery does not imply that
 * runtime or access coordination finished.
 */
export const CapsuleStartReceiptSchema = CapsuleOperationReceiptSchema.extend({
  operationType: z.literal(CapsuleOperationType.START),
}).strict()

/**
 * Receipt for durable stop acceptance or replay. Acceptance does not imply that
 * SSH relays, previews, or the runtime have stopped. Consumers must read
 * authoritative operation and capsule state.
 */
export const CapsuleStopReceiptSchema = CapsuleOperationReceiptSchema.extend({
  operationType: z.literal(CapsuleOperationType.STOP),
}).strict()

/**
 * Receipt for durable Create Snapshot acceptance or replay.
 */
export const CapsuleSnapshotCreateReceiptSchema = CapsuleOperationReceiptSchema.extend({
  operationType: z.literal(CapsuleOperationType.SNAPSHOT_CREATE),
}).strict()

/**
 * Authoritative client-safe durable operation state.
 */
export const CapsuleOperationSummarySchema = z
  .object({
    id: z.uuid(),
    capsuleId: z.uuid(),
    actor: CapsuleActorReferenceSchema,
    type: CapsuleOperationTypeSchema,
    status: CapsuleOperationStatusSchema,
    acceptedAt: CapsuleOperationTimestampSchema,
    executionStartedAt: CapsuleOperationTimestampSchema.nullable(),
    providerMutationStartedAt: CapsuleOperationTimestampSchema.nullable(),
    completedAt: CapsuleOperationTimestampSchema.nullable(),
    failedAt: CapsuleOperationTimestampSchema.nullable(),
    failure: CapsuleFailureSchema.nullable(),
  })
  .strict()

/**
 * Inspection-only step projection. Step diagnostics remain server-side; the
 * operation's failure explains a failed outcome.
 */
export const CapsuleOperationStepSummarySchema = z
  .object({
    key: z.string().min(1),
    status: CapsuleOperationStepStatusSchema,
    startedAt: CapsuleOperationTimestampSchema.nullable(),
    completedAt: CapsuleOperationTimestampSchema.nullable(),
    failedAt: CapsuleOperationTimestampSchema.nullable(),
  })
  .strict()

/**
 * Shared installation progress of a recipe-backed create.
 */
export const CapsuleSeedProgressSchema = z
  .object({
    role: CapsuleSeedRoleSchema,
    status: SeedBuildStatusSchema,
    phases: z.array(
      CapsuleOperationStepSummarySchema.extend({
        source: CapsuleBlueprintIdentifierSchema.nullable(),
      }).strict(),
    ),
  })
  .strict()

/**
 * The operation status is authoritative. Steps are accounting records, so a
 * terminal operation may retain a step that never finished.
 */
export const CapsuleOperationDetailSchema = CapsuleOperationSummarySchema.extend({
  observedAt: CapsuleOperationTimestampSchema,
  steps: z.array(CapsuleOperationStepSummarySchema),
  isFork: z.boolean(),
  seedProgress: CapsuleSeedProgressSchema.nullable(),
}).strict()

/**
 * Newest first. `nextCursor` is the last returned operation ID, or null when no
 * older operations remain.
 */
export const CapsuleOperationPageSchema = z
  .object({
    operations: z.array(CapsuleOperationSummarySchema),
    nextCursor: z.uuid().nullable(),
  })
  .strict()

export type CapsuleOperationIdempotencyKey = z.infer<typeof CapsuleOperationIdempotencyKeySchema>
export type CapsuleOperationRequestHash = z.infer<typeof CapsuleOperationRequestHashSchema>
export type CapsuleDestroyOptionsInput = z.input<typeof CapsuleDestroyOptionsSchema>
export type CapsuleDestroyOptions = z.output<typeof CapsuleDestroyOptionsSchema>
export type CapsuleOperationReceipt = z.infer<typeof CapsuleOperationReceiptSchema>
export type CapsuleCreateReceipt = z.infer<typeof CapsuleCreateReceiptSchema>
export type CapsuleStartReceipt = z.infer<typeof CapsuleStartReceiptSchema>
export type CapsuleStopReceipt = z.infer<typeof CapsuleStopReceiptSchema>
export type CapsuleDestroyReceipt = z.infer<typeof CapsuleDestroyReceiptSchema>
export type CapsuleSnapshotCreateReceipt = z.infer<typeof CapsuleSnapshotCreateReceiptSchema>
export type CapsuleOperationSummary = z.infer<typeof CapsuleOperationSummarySchema>
export type CapsuleOperationStepSummary = z.infer<typeof CapsuleOperationStepSummarySchema>
export type CapsuleSeedProgress = z.infer<typeof CapsuleSeedProgressSchema>
export type CapsuleOperationDetail = z.infer<typeof CapsuleOperationDetailSchema>
export type CapsuleOperationPage = z.infer<typeof CapsuleOperationPageSchema>
