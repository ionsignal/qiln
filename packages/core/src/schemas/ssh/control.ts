import { z } from 'zod'
import { SshAccessBlockReason, SshAccessInitializationReasonSchema, SshCapsuleAccessSummarySchema } from './access'

export const SshAccessInitializeInputSchema = z
  .object({
    capsuleId: z.uuid(),
    reason: SshAccessInitializationReasonSchema,
  })
  .strict()

export const SshAccessEnableInputSchema = z
  .object({
    capsuleId: z.uuid(),
  })
  .strict()

export const SshAccessGetInputSchema = z
  .object({
    capsuleId: z.uuid(),
  })
  .strict()

/**
 * Stop and snapshot revocations are authorized by their capsule alone.
 * Destroy revocation is authorized only by one durable destroy operation.
 */
export const SshAccessRevokeInputSchema = z.discriminatedUnion('reason', [
  z
    .object({
      capsuleId: z.uuid(),
      reason: z.enum([SshAccessBlockReason.CAPSULE_STOP, SshAccessBlockReason.SNAPSHOT_CREATE]),
    })
    .strict(),
  z
    .object({
      capsuleId: z.uuid(),
      reason: z.literal(SshAccessBlockReason.CAPSULE_DESTROY),
      operationId: z.uuid(),
    })
    .strict(),
])

/**
 * Committed Host revocation and relay-closure accounting.
 *
 * `relayClosureConfirmed: true` means every relay selected by the blocking
 * transaction has been closed in the local gateway registry and durably marked
 * closed. Worker lifecycle code must not proceed without this result.
 */
export const SshAccessRevocationReportSchema = z
  .object({
    revokedGrantCount: z.number().int().nonnegative(),
    revokedTicketCount: z.number().int().nonnegative(),
    closedRelayCount: z.number().int().nonnegative(),
    relayClosureConfirmed: z.literal(true),
  })
  .strict()

export const SshAccessMutationOutputSchema = z
  .object({
    access: SshCapsuleAccessSummarySchema,
    changed: z.boolean(),
    revocation: SshAccessRevocationReportSchema.nullable(),
  })
  .strict()

export type SshAccessInitializeInput = z.infer<typeof SshAccessInitializeInputSchema>
export type SshAccessEnableInput = z.infer<typeof SshAccessEnableInputSchema>
export type SshAccessGetInput = z.infer<typeof SshAccessGetInputSchema>
export type SshAccessRevokeInput = z.infer<typeof SshAccessRevokeInputSchema>
export type SshAccessRevocationReport = z.infer<typeof SshAccessRevocationReportSchema>
export type SshAccessMutationOutput = z.infer<typeof SshAccessMutationOutputSchema>
