import { z } from 'zod'
import { CapsuleNameSchema } from '../capsule/state'
import {
  SshPublicKeyAlgorithmSchema,
  SshPublicKeyFingerprintSchema,
  SshPublicKeyLabelSchema,
  SshTimestampSchema,
} from './key'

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
 *
 * Owner identities are denormalized audit evidence in Host persistence.
 * Authorization must still prove current key, capsule, and access-fence
 * relationships transactionally.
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

/**
 * Stock OpenSSH configuration generated for one active user key and grant.
 *
 * `config` contains no private key, ticket, destination IP, capsule credential,
 * or callback credential.
 */
export const SshOpenSshConfigOutputSchema = z
  .object({
    gatewayHostAlias: SshConfigAliasSchema,
    capsuleHostAlias: SshConfigAliasSchema,
    capsuleName: CapsuleNameSchema,
    config: z
      .string()
      .min(1)
      .max(16 * 1024),
  })
  .strict()

export type SshGrantSummary = z.infer<typeof SshGrantSummarySchema>
export type SshGrantBindInput = z.infer<typeof SshGrantBindInputSchema>
export type SshGrantRevokeInput = z.infer<typeof SshGrantRevokeInputSchema>
export type SshOpenSshConfigInput = z.infer<typeof SshOpenSshConfigInputSchema>
export type SshConfigAlias = z.infer<typeof SshConfigAliasSchema>
export type SshOpenSshConfigOutput = z.infer<typeof SshOpenSshConfigOutputSchema>
