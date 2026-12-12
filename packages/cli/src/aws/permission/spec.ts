import { z } from 'zod'
import { canonical, sameJson } from '../../json'
import type { AwsConnection } from '../types'
import { computePolicy } from './compute'
import { foundationPolicy } from './foundation'
import { POLICY_KEYS, policyMap, type PolicyMap } from './keys'
import {
  digest,
  emptySnapshot,
  perPolicy,
  policyArn,
  policyDocumentSchema,
  type PolicyDocument,
  type PolicySnapshot,
} from './policy'

export const PERMISSION_VERSION = 1

function setDigest(policies: PolicyMap<PolicyDocument>): string {
  return digest(canonical(policyMap(key => policies[key].sha256)))
}

export const permissionEvidenceSchema = z
  .strictObject({
    version: z.int().min(1),
    policies: perPolicy(policyDocumentSchema),
    sha256: z.string(),
  })
  .refine(({ policies, sha256 }) => sha256 === setDigest(policies), 'Expected the digest of the policy set.')

export type PermissionEvidence = z.infer<typeof permissionEvidenceSchema>

export interface PermissionSpec extends PermissionEvidence {
  version: typeof PERMISSION_VERSION
}

export type Mode = 'enroll' | 'replace' | 'none'

const BUILDERS: PolicyMap<(accountId: string) => string> = {
  foundation: foundationPolicy,
  compute: computePolicy,
}

export function specification(accountId: string, connection: string): PermissionSpec {
  for (const key of POLICY_KEYS) {
    policyArn(accountId, connection, key)
  }
  const policies = policyMap(key => {
    const document = BUILDERS[key](accountId)
    return {
      document,
      sha256: digest(document),
    }
  })
  return {
    version: PERMISSION_VERSION,
    policies,
    sha256: setDigest(policies),
  }
}

export function isSpec(value: unknown, accountId: string, connection: string): value is PermissionSpec {
  if (!permissionEvidenceSchema.safeParse(value).success) {
    return false
  }
  try {
    return sameJson(value, specification(accountId, connection))
  } catch {
    return false
  }
}

export function reconciliationMode(prior: PolicySnapshot, desired: PolicyDocument): Mode {
  if (prior.policy === null) {
    return 'enroll'
  }
  return prior.policy.sha256 === desired.sha256 ? 'none' : 'replace'
}

export function reconciliation(prior: PolicyMap<PolicySnapshot> | null, desired: PermissionEvidence): PolicyMap<Mode> {
  return policyMap(key => reconciliationMode(prior?.[key] ?? emptySnapshot(), desired.policies[key]))
}

export function reviewRequired({ identity, name, authority }: AwsConnection): boolean {
  if (authority.kind !== 'created') {
    return false
  }
  const desired = specification(identity.accountId, name)
  const { verified } = authority
  return (
    verified.version !== desired.version ||
    verified.sha256 !== desired.sha256 ||
    POLICY_KEYS.some(key => authority.policies[key] === undefined || verified.policies[key] === undefined)
  )
}
