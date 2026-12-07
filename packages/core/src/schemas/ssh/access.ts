import { z } from 'zod'
import { CapsuleNameSchema } from '../capsule/state'
import { SshTimestampSchema } from './key'

export const SshAccessState = {
  BLOCKED: 'blocked',
  ENABLED: 'enabled',
} as const

export type SshAccessState = (typeof SshAccessState)[keyof typeof SshAccessState]

export const SshAccessStateValues = [SshAccessState.BLOCKED, SshAccessState.ENABLED] as const
export const SshAccessStateSchema = z.enum(SshAccessStateValues)

/**
 * Durable reasons for blocking capsule SSH access.
 *
 * These values describe access-fence policy rather than provider runtime
 * failure details.
 */
export const SshAccessBlockReason = {
  CAPSULE_CREATED: 'capsule_created',
  CAPSULE_STOP: 'capsule_stop',
  SNAPSHOT_CREATE: 'snapshot_create',
  CAPSULE_DESTROY: 'capsule_destroy',
  ADMIN_REVOKED: 'admin_revoked',
  POLICY_FAILURE: 'policy_failure',
} as const

export type SshAccessBlockReason = (typeof SshAccessBlockReason)[keyof typeof SshAccessBlockReason]

export const SshAccessBlockReasonValues = [
  SshAccessBlockReason.CAPSULE_CREATED,
  SshAccessBlockReason.CAPSULE_STOP,
  SshAccessBlockReason.SNAPSHOT_CREATE,
  SshAccessBlockReason.CAPSULE_DESTROY,
  SshAccessBlockReason.ADMIN_REVOKED,
  SshAccessBlockReason.POLICY_FAILURE,
] as const

export const SshAccessBlockReasonSchema = z.enum(SshAccessBlockReasonValues)

export const SshAccessInitializationReasonSchema = z.literal(SshAccessBlockReason.CAPSULE_CREATED)

/**
 * Client-safe state of the Host-owned per-capsule SSH access fence.
 *
 * The capsule relation remains authoritative for owner identity. The capsule
 * name is included only as a read projection.
 */
export const SshCapsuleAccessSummarySchema = z
  .object({
    capsuleId: z.uuid(),
    capsuleName: CapsuleNameSchema,
    state: SshAccessStateSchema,
    blockReason: SshAccessBlockReasonSchema.nullable(),
    enabledAt: SshTimestampSchema.nullable(),
    blockedAt: SshTimestampSchema.nullable(),
    createdAt: SshTimestampSchema,
    updatedAt: SshTimestampSchema,
  })
  .strict()
  .superRefine((access, context) => {
    if (access.state === SshAccessState.ENABLED) {
      if (access.blockReason !== null) {
        context.addIssue({
          code: 'custom',
          path: ['blockReason'],
          message: 'An enabled SSH access fence cannot retain a block reason.',
        })
      }
      if (access.enabledAt === null) {
        context.addIssue({
          code: 'custom',
          path: ['enabledAt'],
          message: 'An enabled SSH access fence requires an enablement timestamp.',
        })
      }
      return
    }
    if (access.blockReason === null) {
      context.addIssue({
        code: 'custom',
        path: ['blockReason'],
        message: 'A blocked SSH access fence requires a block reason.',
      })
    }
    if (access.blockedAt === null) {
      context.addIssue({
        code: 'custom',
        path: ['blockedAt'],
        message: 'A blocked SSH access fence requires a block timestamp.',
      })
    }
  })

export type SshAccessInitializationReason = z.infer<typeof SshAccessInitializationReasonSchema>
export type SshCapsuleAccessSummary = z.infer<typeof SshCapsuleAccessSummarySchema>
