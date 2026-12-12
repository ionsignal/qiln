import { z } from 'zod'
import { isInstallerErrorCode, type InstallerErrorCode } from '../../diagnostic/error'
import { operationId, timestamp } from '../../journal/step'
import { sameJson } from '../../json'
import { operatorArn } from '../operator'
import { POLICY_KEYS, type PolicyKey } from '../permission/keys'
import { perPolicy, policyArn, policyIdentitySchema, policySnapshotSchema } from '../permission/policy'
import { permissionEvidenceSchema, type PermissionSpec } from '../permission/spec'
import { count } from '../primitives'
import { AWS_RECORD_VERSION } from '../spec'
import {
  accountIdSchema,
  identitySchema,
  nameSchema,
  permissionMetadataSchema,
  regionSchema,
  type AwsIdentity,
} from '../types'
import { reviewSchema } from './documents'

export type { PolicyReview } from './documents'

export interface Target {
  accountId: string
  connection: string
  creationId: string
}

export interface Binding extends Target {
  operator: AwsIdentity
}

const loginObservationSchema = z.strictObject({
  createdAt: timestamp,
  passwordResetRequired: z.boolean().nullable(),
})

export const passwordReceiptSchema = z.strictObject({
  createdAt: timestamp,
  delivered: z.boolean(),
})

export const readinessSchema = z.strictObject({
  passwordResetRequired: z.boolean().nullable(),
  mfaDevices: count,
  accessKeys: count,
})

const permissionInspectionSchema = z.strictObject({
  signIn: reviewSchema,
  login: loginObservationSchema.nullable(),
  policies: perPolicy(policySnapshotSchema),
})

export const rootIdentitySchema = z
  .strictObject({
    accountId: accountIdSchema,
    arn: z.string(),
  })
  .refine(({ accountId, arn }) => arn === `arn:aws:iam::${accountId}:root`, 'Expected the account root ARN.')

const rootInspectionSchema = z.strictObject({
  identity: rootIdentitySchema,
  expiresAt: timestamp,
  mfaConfigured: z.boolean(),
})

export const inspectionSchema = z
  .strictObject({
    root: rootInspectionSchema,
    signIn: reviewSchema,
    before: permissionInspectionSchema.nullable(),
  })
  .refine(({ signIn, before }) => before === null || sameJson(before.signIn, signIn), 'Expected one sign-in review.')

const approvalSchema = z
  .strictObject({
    approvedAt: timestamp,
    inspection: inspectionSchema,
    permission: permissionEvidenceSchema,
  })
  .refine(({ inspection }) => inspection.root.mfaConfigured, 'Expected root MFA at approval.')

const operationKindSchema = z.enum(['onboard', 'maintain'])

export type LoginObservation = z.infer<typeof loginObservationSchema>
export type PasswordReceipt = z.infer<typeof passwordReceiptSchema>
export type Readiness = z.infer<typeof readinessSchema>
export type PermissionInspection = z.infer<typeof permissionInspectionSchema>
export type RootIdentity = z.infer<typeof rootIdentitySchema>
export type RootInspection = z.infer<typeof rootInspectionSchema>
export type Inspection = z.infer<typeof inspectionSchema>
export type Approval = z.infer<typeof approvalSchema>
export type OperationKind = z.infer<typeof operationKindSchema>

export interface Proposal {
  operationId: string
  kind: OperationKind
  operatorArn: string
  deploymentRegion: string
  inspection: Inspection
  permission: PermissionSpec
}

const MUTATIONS = [
  'create-user',
  'attach-signin',
  'grant-self',
  'create-policy',
  'attach-policy',
  'replace-policy',
  'password',
] as const

const POLICY_ACTIONS = ['create-policy', 'attach-policy', 'replace-policy'] as const

const mutationActionSchema = z.enum(MUTATIONS)
const policyActionSchema = z.enum(POLICY_ACTIONS)
const policyKeySchema = z.enum(POLICY_KEYS)

type PolicyAction = z.infer<typeof policyActionSchema>
export type MutationAction = z.infer<typeof mutationActionSchema>

function isPolicyAction(action: MutationAction): action is PolicyAction {
  return policyActionSchema.safeParse(action).success
}

export interface MutationProgress {
  action: MutationAction
  key: PolicyKey | null
  phase: 'started' | 'verified'
}

export const mutationResultSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('operator'), identity: identitySchema }),
  z.strictObject({ kind: z.literal('done'), action: z.enum(['attach-signin', 'grant-self']) }),
  z.strictObject({ kind: z.literal('policy'), action: policyActionSchema, key: policyKeySchema, policy: policyIdentitySchema }),
  z.strictObject({ kind: z.literal('password'), receipt: passwordReceiptSchema }),
])

export type MutationResult = z.infer<typeof mutationResultSchema>

/**
 * Whether a validated result answers the mutation that was approved.
 */
function answers(result: MutationResult, action: MutationAction, key: PolicyKey | null): boolean {
  switch (result.kind) {
    case 'operator':
      return action === 'create-user'
    case 'done':
      return result.action === action
    case 'policy':
      return result.action === action && result.key === key
    case 'password':
      return action === 'password'
  }
}

export function isMutationResult(
  value: unknown,
  action: MutationAction,
  key: PolicyKey | null = null,
): value is MutationResult {
  const parsed = mutationResultSchema.safeParse(value)
  return parsed.success && answers(parsed.data, action, key)
}

/**
 * This is the outstanding mutation, not a history. Returned evidence is saved
 * before read verification; an unresolved intent is never resumed automatically.
 * `key` names the policy of a policy action and is null otherwise.
 */
const mutationSchema = z
  .strictObject({
    id: operationId,
    action: mutationActionSchema,
    key: policyKeySchema.nullable(),
    approvedAt: timestamp,
    returned: mutationResultSchema.nullable(),
    verifiedAt: timestamp.nullable(),
  })
  .refine(
    ({ action, key, returned, verifiedAt }) =>
      (key !== null) === isPolicyAction(action) &&
      (returned === null ? verifiedAt === null : answers(returned, action, key)) &&
      (verifiedAt === null || returned?.kind !== 'password' || returned.receipt.delivered),
    'Expected a consistent mutation.',
  )

export type Mutation = z.infer<typeof mutationSchema>

const pendingShape = z.strictObject({
  version: z.literal(AWS_RECORD_VERSION.pending),
  id: operationId,
  name: nameSchema,
  kind: operationKindSchema,
  region: regionSchema,
  accountId: accountIdSchema.nullable(),
  creationId: operationId,
  operator: identitySchema.nullable(),
  policies: perPolicy(policyIdentitySchema.nullable()),
  approval: approvalSchema.nullable(),
  mutation: mutationSchema.nullable(),
  password: passwordReceiptSchema.nullable(),
  verified: permissionMetadataSchema.nullable(),
  termination: z.enum(['confirmed', 'unconfirmed']),
  cleanup: z.enum(['pending', 'completed', 'unconfirmed']),
  failureCode: z.custom<InstallerErrorCode>(isInstallerErrorCode).nullable(),
  startedAt: timestamp,
})

export type Pending = z.infer<typeof pendingShape>

/**
 * Identity inputs abort further validation, so the ARNs derived here are never
 * built from an invalid account or name.
 */
function isIdentified({ id, name, kind, accountId, creationId, operator, password, policies, termination, cleanup }: Pending): boolean {
  return (
    (kind === 'onboard' ? creationId === id : accountId !== null && operator !== null && password === null) &&
    (operator === null ||
      (operator.accountId === accountId && operator.arn === operatorArn(operator.accountId, name))) &&
    POLICY_KEYS.every(key => {
      const policy = policies[key]
      return policy === null || (accountId !== null && policy.arn === policyArn(accountId, name, key))
    }) &&
    (cleanup !== 'completed' || termination === 'confirmed')
  )
}

function hasApprovalScope({ name, kind, accountId }: Pending, { inspection }: Approval): boolean {
  const root = inspection.root.identity.accountId
  const prior = inspection.before?.policies
  return (
    root === accountId &&
    (kind === 'onboard' ? inspection.before === null : inspection.before?.login != null) &&
    POLICY_KEYS.every(key => {
      const policy = prior?.[key].policy
      return policy == null || policy.arn === policyArn(root, name, key)
    })
  )
}

function holdsMutation({ kind, operator, policies, password, mutation }: Pending): boolean {
  if (mutation === null) {
    return true
  }
  const { action, returned } = mutation
  return (
    (kind === 'onboard' || isPolicyAction(action)) &&
    (returned?.kind !== 'operator' || sameJson(returned.identity, operator)) &&
    (returned?.kind !== 'policy' || sameJson(returned.policy, policies[returned.key])) &&
    (returned?.kind !== 'password' || sameJson(returned.receipt, password))
  )
}

function isVerified({ kind, policies, mutation, password, verified }: Pending, { permission }: Approval): boolean {
  if (verified === null) {
    return true
  }
  return (
    verified.version === permission.version &&
    verified.sha256 === permission.sha256 &&
    POLICY_KEYS.every(key => {
      const policy = policies[key]
      const verification = verified.policies[key]
      return (
        policy !== null &&
        verification !== undefined &&
        verification.policyVersion === policy.versionId &&
        verification.sha256 === policy.sha256 &&
        policy.sha256 === permission.policies[key].sha256
      )
    }) &&
    (mutation === null || mutation.verifiedAt !== null) &&
    (kind !== 'onboard' || password?.delivered === true)
  )
}

function followsApproval(record: Pending): boolean {
  const { approval, mutation, password, policies, verified } = record
  if (approval === null) {
    return mutation === null && password === null && verified === null && POLICY_KEYS.every(key => policies[key] === null)
  }
  return hasApprovalScope(record, approval) && holdsMutation(record) && isVerified(record, approval)
}

export function ready(value: Readiness): boolean {
  return value.passwordResetRequired === false && value.accessKeys === 0
}

export const pendingSchema = pendingShape
  .refine(isIdentified, 'Expected an operation bound to its connection and operator.')
  .refine(followsApproval, 'Expected evidence that follows its approval.')
