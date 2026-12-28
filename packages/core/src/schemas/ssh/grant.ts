import { z } from 'zod'
import { CapsuleNameSchema } from '../capsule/state'
import {
  SshPublicKeyAlgorithmSchema,
  SshPublicKeyFingerprintSchema,
  SshPublicKeyLabelSchema,
  SshTimestampSchema,
} from './key'

export const MAX_SSH_CONFIG_LENGTH = 256 * 1024

const SSH_CONFIG_ALIAS_PATTERN = /^[a-zA-Z0-9](?:[a-zA-Z0-9._-]{0,126}[a-zA-Z0-9])?$/

export const SshGrantStatus = {
  ACTIVE: 'active',
  REVOKED: 'revoked',
} as const

export type SshGrantStatus = (typeof SshGrantStatus)[keyof typeof SshGrantStatus]

export const SshGrantStatusValues = [SshGrantStatus.ACTIVE, SshGrantStatus.REVOKED] as const
export const SshGrantStatusSchema = z.enum(SshGrantStatusValues)

/**
 * Client-safe admin and user projection of one SSH public-key binding.
 */
export const SshGrantSummarySchema = z
  .object({
    id: z.uuid(),
    publicKeyId: z.uuid(),
    keyOwnerUserId: z.uuid(),
    capsuleOwnerUserId: z.uuid(),
    capsuleId: z.uuid(),
    capsuleName: CapsuleNameSchema,
    boundByAdminUserId: z.uuid(),
    revokedByUserId: z.uuid().nullable(),
    keyAlgorithm: SshPublicKeyAlgorithmSchema,
    keyFingerprint: SshPublicKeyFingerprintSchema,
    keyLabel: SshPublicKeyLabelSchema.nullable(),
    status: SshGrantStatusSchema,
    createdAt: SshTimestampSchema,
    revokedAt: SshTimestampSchema.nullable(),
  })
  .strict()
  .superRefine((grant, context) => {
    if (grant.status === SshGrantStatus.ACTIVE && grant.revokedAt !== null) {
      context.addIssue({
        code: 'custom',
        path: ['revokedAt'],
        message: 'An active SSH grant cannot have a revocation timestamp.',
      })
    }
    if (grant.status === SshGrantStatus.REVOKED && grant.revokedAt === null) {
      context.addIssue({
        code: 'custom',
        path: ['revokedAt'],
        message: 'A revoked SSH grant requires a revocation timestamp.',
      })
    }
  })

export const SshGrantBindInputSchema = z
  .object({
    publicKeyId: z.uuid(),
    capsuleId: z.uuid(),
  })
  .strict()

export const SshGrantRevokeInputSchema = z
  .object({
    grantId: z.uuid(),
  })
  .strict()

export const SshOpenSshConfigInputSchema = z
  .object({
    publicKeyId: z.uuid(),
  })
  .strict()

export const SshConfigAliasSchema = z.string().min(1).max(128).regex(SSH_CONFIG_ALIAS_PATTERN, {
  message: 'Generated SSH config aliases contain unsupported characters.',
})

export const SshOpenSshCapsuleSchema = z
  .object({
    grantId: z.uuid(),
    capsuleId: z.uuid(),
    capsuleName: CapsuleNameSchema,
    capsuleHostAlias: SshConfigAliasSchema,
  })
  .strict()

/**
 * Complete replaceable OpenSSH document for one active user key, covering every
 * grant that is currently eligible. Both `capsules` and `config` are empty when
 * no grant qualifies.
 */
export const SshOpenSshConfigOutputSchema = z
  .object({
    gatewayHostAlias: SshConfigAliasSchema,
    capsules: z.array(SshOpenSshCapsuleSchema),
    config: z.string().max(MAX_SSH_CONFIG_LENGTH),
  })
  .strict()

export type SshGrantSummary = z.infer<typeof SshGrantSummarySchema>
export type SshGrantBindInput = z.infer<typeof SshGrantBindInputSchema>
export type SshGrantRevokeInput = z.infer<typeof SshGrantRevokeInputSchema>
export type SshOpenSshConfigInput = z.infer<typeof SshOpenSshConfigInputSchema>
export type SshConfigAlias = z.infer<typeof SshConfigAliasSchema>
export type SshOpenSshCapsule = z.infer<typeof SshOpenSshCapsuleSchema>
export type SshOpenSshConfigOutput = z.infer<typeof SshOpenSshConfigOutputSchema>
