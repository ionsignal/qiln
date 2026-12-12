import { z } from 'zod'
import { operationId } from '../../journal/step'
import { childReplySchema, COMMON_CODES } from '../child/protocol'
import { perPolicy, policyIdentitySchema } from '../permission/policy'
import { regionSchema } from '../types'
import { inspectionSchema, mutationResultSchema, readinessSchema } from './types'

export const FAILURES = [
  'AWS_ROOT_REQUIRED',
  'AWS_ROOT_MFA_REQUIRED',
  'AWS_BOOTSTRAP_CONFLICT',
  'AWS_BOOTSTRAP_OWNERSHIP_INVALID',
  'AWS_BOOTSTRAP_POLICY_CHANGED',
  'AWS_BOOTSTRAP_INSPECTION_FAILED',
  'AWS_BOOTSTRAP_VERIFICATION_FAILED',
  'AWS_BOOTSTRAP_READINESS_UNKNOWN',
  'AWS_BOOTSTRAP_PASSWORD_REJECTED',
  'AWS_BOOTSTRAP_PASSWORD_UNAVAILABLE',
  'AWS_PERMISSION_STATE_INVALID',
  'AWS_PERMISSION_RECORDED',
  'AWS_PERMISSION_POLICY_TOO_LARGE',
  'AWS_PERMISSION_VERSION_LIMIT',
  'AWS_LOCK_CHANGED',
  'AWS_SSO_UNSUPPORTED',
  'AWS_PROFILE_INVALID',
  'AWS_ROOT_REFUSED',
  'AWS_PRINCIPAL_UNSUPPORTED',
  'AWS_IDENTITY_INVALID',
  'AWS_IDENTITY_MISMATCH',
] as const

export const ACTIONS = ['inspect', 'mutate', 'verify-mutation', 'readiness', 'verify'] as const

export const requestSchema = z.strictObject({
  kind: z.enum(ACTIONS),
  operationId,
  region: regionSchema,
})

const resultSchema = z.union([
  z.strictObject({ kind: z.literal('inspection'), inspection: inspectionSchema }),
  mutationResultSchema,
  z.strictObject({ kind: z.literal('readiness'), readiness: readinessSchema }),
  z.strictObject({ kind: z.literal('verified'), policies: perPolicy(policyIdentitySchema) }),
])

const CODES = [...COMMON_CODES, ...FAILURES] as const

export type Action = (typeof ACTIONS)[number]
export type Result = z.infer<typeof resultSchema>
export type Request = z.infer<typeof requestSchema>

export const replySchema = childReplySchema(resultSchema, CODES)
