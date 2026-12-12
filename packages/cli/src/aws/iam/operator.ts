import {
  AttachUserPolicyCommand,
  GetAccountSummaryCommand,
  GetLoginProfileCommand,
  GetPolicyCommand,
  GetPolicyVersionCommand,
  GetUserCommand,
  GetUserPolicyCommand,
  ListAccessKeysCommand,
  ListAttachedUserPoliciesCommand,
  ListGroupsForUserCommand,
  ListUserPoliciesCommand,
  ListUserTagsCommand,
  PutUserPolicyCommand,
  type IAMClient,
  type LoginProfile,
  type User,
} from '@aws-sdk/client-iam'
import { checkTags, fail, type Call, type Iam } from './client'
import { POLICY, reviewOf, sameReview, selfService } from './documents'
import { requireIdentity, verifyIdentity } from '../auth/identity'
import { document } from '../permission/document'
import { OPERATOR_PATH, operatorArn, operatorName } from '../operator'
import { POLICY_KEYS } from '../permission/keys'
import { policyArn, validVersionId } from '../permission/policy'
import type { AwsIdentity } from '../types'
import type { Binding, LoginObservation, PolicyReview, Target } from './types'

/**
 * How much of the operator's configuration a baseline expects: nothing
 * attached, only the sign-in policy, or the sign-in policy and self-service.
 */
export type Stage = 'empty' | 'signin' | 'self'

export async function accountMfa(iam: Iam): Promise<boolean> {
  const response = await iam.send((client, call) => client.send(new GetAccountSummaryCommand({}), call))
  const enabled = response.SummaryMap?.AccountMFAEnabled
  if (enabled !== 0 && enabled !== 1) {
    return fail('AWS_BOOTSTRAP_INSPECTION_FAILED')
  }
  return enabled === 1
}

export async function signInReview(iam: Iam, signal?: AbortSignal): Promise<PolicyReview> {
  const response = await iam.send(
    (client, call) => client.send(new GetPolicyCommand({ PolicyArn: POLICY.managedArn }), call),
    signal,
  )
  if (response.Policy?.Arn !== POLICY.managedArn || !validVersionId(response.Policy.DefaultVersionId)) {
    return fail('AWS_BOOTSTRAP_INSPECTION_FAILED')
  }
  const versionId = response.Policy.DefaultVersionId
  const version = await iam.send(
    (client, call) => client.send(new GetPolicyVersionCommand({ PolicyArn: POLICY.managedArn, VersionId: versionId }), call),
    signal,
  )
  if (version.PolicyVersion?.VersionId !== versionId || version.PolicyVersion.IsDefaultVersion !== true) {
    return fail('AWS_BOOTSTRAP_POLICY_CHANGED')
  }
  return reviewOf(versionId, version.PolicyVersion.Document)
}

export async function requireReview(iam: Iam, expected: PolicyReview, signal?: AbortSignal): Promise<void> {
  if (!sameReview(await signInReview(iam, signal), expected)) {
    fail('AWS_BOOTSTRAP_POLICY_CHANGED')
  }
}

export function identityOf(user: User | undefined, target: Target): AwsIdentity {
  if (
    !user ||
    user.UserName !== operatorName(target.connection) ||
    user.Path !== OPERATOR_PATH ||
    user.Arn !== operatorArn(target.accountId, target.connection) ||
    user.PermissionsBoundary !== undefined
  ) {
    return fail('AWS_BOOTSTRAP_OWNERSHIP_INVALID')
  }
  return verifyIdentity({
    accountId: target.accountId,
    arn: user.Arn,
    userId: user.UserId,
  })
}

async function findUser(iam: Iam, target: Target, signal?: AbortSignal): Promise<User | undefined> {
  const response = await iam.find(
    (client, call) => client.send(new GetUserCommand({ UserName: operatorName(target.connection) }), call),
    signal,
  )
  return response === undefined ? undefined : (response.User ?? fail('AWS_BOOTSTRAP_INSPECTION_FAILED'))
}

export async function absent(iam: Iam, target: Target): Promise<void> {
  if (await findUser(iam, target)) {
    fail('AWS_BOOTSTRAP_CONFLICT')
  }
}

async function owned(iam: Iam, binding: Binding, signal?: AbortSignal, propagating = false): Promise<boolean> {
  const user = await findUser(iam, binding, signal)
  if (!user) {
    return propagating ? false : fail('AWS_BOOTSTRAP_OWNERSHIP_INVALID')
  }
  requireIdentity(identityOf(user, binding), binding.operator)
  const userName = operatorName(binding.connection)
  const tags = await iam.list(
    (client, call, Marker) => client.send(new ListUserTagsCommand({ UserName: userName, Marker }), call),
    response => response.Tags,
    signal,
  )
  return checkTags(tags, binding, propagating)
}

/**
 * Null when the profile is absent or malformed, which callers judge.
 */
export function loginFrom(profile: LoginProfile | undefined, userName: string): LoginObservation | null {
  if (
    !profile ||
    profile.UserName !== userName ||
    !(profile.CreateDate instanceof Date) ||
    !Number.isFinite(profile.CreateDate.getTime()) ||
    (profile.PasswordResetRequired !== undefined && typeof profile.PasswordResetRequired !== 'boolean')
  ) {
    return null
  }
  return {
    createdAt: profile.CreateDate.toISOString(),
    passwordResetRequired: profile.PasswordResetRequired ?? null,
  }
}

export async function login(iam: Iam, binding: Binding, signal?: AbortSignal): Promise<LoginObservation | null> {
  const userName = operatorName(binding.connection)
  const response = await iam.find(
    (client, call) => client.send(new GetLoginProfileCommand({ UserName: userName }), call),
    signal,
  )
  if (response === undefined) {
    return null
  }
  return loginFrom(response.LoginProfile, userName) ?? fail('AWS_BOOTSTRAP_INSPECTION_FAILED')
}

export async function noLogin(iam: Iam, binding: Binding, signal?: AbortSignal): Promise<void> {
  if (await login(iam, binding, signal)) {
    fail('AWS_BOOTSTRAP_CONFLICT')
  }
}

/**
 * Checks the user's baseline: owner, no groups or keys, and exactly the
 * expected attachments and inline policy. With `'observed'`, any subset of the
 * managed policies may be attached, and the snapshots report which are.
 */
export async function baseline(
  iam: Iam,
  binding: Binding,
  stage: Stage,
  signIn: PolicyReview,
  policyArns: readonly string[] | 'observed' = [],
  signal?: AbortSignal,
  propagating = false,
): Promise<boolean> {
  if (!(await owned(iam, binding, signal, propagating))) {
    return false
  }
  await requireReview(iam, signIn, signal)
  const userName = operatorName(binding.connection)
  const groups = await iam.list(
    (client, call, Marker) => client.send(new ListGroupsForUserCommand({ UserName: userName, Marker }), call),
    response => response.Groups,
    signal,
  )
  const keys = await iam.list(
    (client, call, Marker) => client.send(new ListAccessKeysCommand({ UserName: userName, Marker }), call),
    response => response.AccessKeyMetadata,
    signal,
  )
  if (groups.length !== 0 || keys.length !== 0) {
    return fail('AWS_BOOTSTRAP_CONFLICT')
  }
  const attachments = await iam.list(
    (client, call, Marker) => client.send(new ListAttachedUserPoliciesCommand({ UserName: userName, Marker }), call),
    response => response.AttachedPolicies ?? [],
    signal,
  )
  const actualAttachments = attachments.map(policy => policy.PolicyArn)
  const signInArns = stage === 'empty' ? [] : [POLICY.managedArn]
  const known = POLICY_KEYS.map(key => policyArn(binding.accountId, binding.connection, key))
  const required = [
    ...signInArns,
    ...(policyArns === 'observed' ? known.filter(arn => actualAttachments.includes(arn)) : policyArns),
  ]
  const allowed = policyArns === 'observed' ? [...signInArns, ...known] : required
  if (
    actualAttachments.some(value => typeof value !== 'string' || !allowed.includes(value)) ||
    new Set(actualAttachments).size !== actualAttachments.length
  ) {
    return fail('AWS_BOOTSTRAP_CONFLICT')
  }
  const inlineNames = await iam.list(
    (client, call, Marker) => client.send(new ListUserPoliciesCommand({ UserName: userName, Marker }), call),
    response => response.PolicyNames,
    signal,
  )
  const expectedInline: readonly string[] = stage === 'self' ? [POLICY.inlineName] : []
  if (
    inlineNames.some(value => !expectedInline.includes(value)) ||
    new Set(inlineNames).size !== inlineNames.length
  ) {
    return fail('AWS_BOOTSTRAP_CONFLICT')
  }
  const complete = actualAttachments.length === required.length && inlineNames.length === expectedInline.length
  if (!complete) {
    return propagating ? false : fail('AWS_BOOTSTRAP_CONFLICT')
  }
  if (stage !== 'self') {
    return true
  }
  const send = (client: IAMClient, call: Call) =>
    client.send(new GetUserPolicyCommand({ UserName: userName, PolicyName: POLICY.inlineName }), call)
  const response = propagating ? await iam.find(send, signal) : await iam.send(send, signal)
  if (response === undefined) {
    return false
  }
  if (
    response.UserName !== userName ||
    response.PolicyName !== POLICY.inlineName ||
    document(response.PolicyDocument) !== selfService(binding.accountId, binding.connection)
  ) {
    return fail('AWS_BOOTSTRAP_CONFLICT')
  }
  return true
}

export async function attachSignIn(iam: Iam, binding: Binding, signIn: PolicyReview): Promise<void> {
  await baseline(iam, binding, 'empty', signIn)
  await noLogin(iam, binding)
  await iam.send((client, call) =>
    client.send(
      new AttachUserPolicyCommand({ UserName: operatorName(binding.connection), PolicyArn: POLICY.managedArn }),
      call,
    ),
  )
}

export async function grantSelf(iam: Iam, binding: Binding, signIn: PolicyReview): Promise<void> {
  await baseline(iam, binding, 'signin', signIn)
  await noLogin(iam, binding)
  await iam.send((client, call) =>
    client.send(
      new PutUserPolicyCommand({
        UserName: operatorName(binding.connection),
        PolicyName: POLICY.inlineName,
        PolicyDocument: selfService(binding.accountId, binding.connection),
      }),
      call,
    ),
  )
}

export async function verifyStage(iam: Iam, binding: Binding, signIn: PolicyReview, stage: Stage): Promise<void> {
  await iam.verify(async signal => {
    if (!(await baseline(iam, binding, stage, signIn, [], signal, true))) {
      return false
    }
    await noLogin(iam, binding, signal)
    return true
  })
}
