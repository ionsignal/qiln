import { createHash } from 'node:crypto'
import { z } from 'zod'
import { InstallerError } from '../../diagnostic/error'
import { document } from './document'
import { invalidPermission } from './invalid'
import { operatorName } from '../operator'
import { POLICY_PATH, policyMap, type PolicyKey } from './keys'
import { policyBindingSchema } from '../types'

export const POLICY_LIMITS = Object.freeze({
  maximumCharacters: 6_144,
  maximumVersions: 5,
})

const VERSION_ID = /^v[1-9][0-9]{0,9}$/

export function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function policyName(connection: string, key: PolicyKey): string {
  return `${operatorName(connection)}-${key}`
}

export function policyArn(accountId: string, connection: string, key: PolicyKey): string {
  if (!/^[0-9]{12}$/.test(accountId)) {
    return invalidPermission()
  }
  return `arn:aws:iam::${accountId}:policy${POLICY_PATH}${policyName(connection, key)}`
}

export function validVersionId(value: unknown): value is string {
  return typeof value === 'string' && VERSION_ID.test(value)
}

export function normalize(value: string | undefined): string {
  const normalized = document(value)
  if (!/^[\x20-\x7e]+$/.test(normalized) || normalized.length > POLICY_LIMITS.maximumCharacters) {
    throw new InstallerError({
      code: 'AWS_PERMISSION_POLICY_TOO_LARGE',
    })
  }
  return normalized
}

function isCanonical(value: string): boolean {
  try {
    return normalize(value) === value
  } catch {
    return false
  }
}

export function perPolicy<S extends z.ZodType>(schema: S) {
  return z.strictObject(policyMap(() => schema))
}

export const policyDocumentSchema = z
  .strictObject({
    document: z.string(),
    sha256: z.string(),
  })
  .refine(
    ({ document: text, sha256 }) => isCanonical(text) && digest(text) === sha256,
    'Expected a canonical policy document and its digest.',
  )

export const policyIdentitySchema = policyBindingSchema.extend({
  versionId: z.string().regex(VERSION_ID),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
})

export const policySnapshotSchema = z
  .strictObject({
    policy: policyIdentitySchema.nullable(),
    versions: z.array(z.string().regex(VERSION_ID)).max(POLICY_LIMITS.maximumVersions),
    attached: z.boolean(),
  })
  .refine(
    ({ policy, versions, attached }) =>
      new Set(versions).size === versions.length &&
      (policy === null ? versions.length === 0 && !attached : versions.includes(policy.versionId)),
    'Expected a consistent policy snapshot.',
  )

export type PolicyDocument = z.infer<typeof policyDocumentSchema>
export type PolicyIdentity = z.infer<typeof policyIdentitySchema>
export type PolicySnapshot = z.infer<typeof policySnapshotSchema>

export function emptySnapshot(): PolicySnapshot {
  return {
    policy: null,
    versions: [],
    attached: false,
  }
}
