import {
  AttachUserPolicyCommand,
  CreatePolicyCommand,
  CreatePolicyVersionCommand,
  GetPolicyCommand,
  GetPolicyVersionCommand,
  ListEntitiesForPolicyCommand,
  ListPolicyTagsCommand,
  ListPolicyVersionsCommand,
  type IAMClient,
  type Policy,
} from '@aws-sdk/client-iam'
import * as operator from './operator'
import { checkTags, fail, ownerTags, type Call, type Iam } from './client'
import { sameJson } from '../../json'
import { operatorName } from '../operator'
import { POLICY_KEYS, POLICY_PATH, policyMap, policyMapAsync, type PolicyKey, type PolicyMap } from '../permission/keys'
import {
  POLICY_LIMITS,
  digest,
  emptySnapshot,
  normalize,
  policyArn,
  policyIdentitySchema,
  policyName,
  validVersionId,
  type PolicyIdentity,
  type PolicySnapshot,
} from '../permission/policy'
import { isSpec, type PermissionEvidence } from '../permission/spec'
import type { PolicyBinding } from '../types'
import type { Binding, PermissionInspection, Target } from './types'

interface Entity {
  kind: 'user' | 'group' | 'role'
  name: string | undefined
  id: string | undefined
}

export interface PolicyChange {
  key: PolicyKey
  before: PolicySnapshot
}

function attachedPolicyArns(target: Target, policies: PolicyMap<PolicySnapshot>): string[] {
  return POLICY_KEYS.filter(key => policies[key].attached).map(key => policyArn(target.accountId, target.connection, key))
}

/**
 * A step's effect may not be visible yet: nothing is observable, or only states
 * between the prior and the expected snapshot are.
 */
function inTransit(actual: PolicySnapshot | null, before: PolicySnapshot, expected: PolicySnapshot): boolean {
  if (actual === null) {
    return true
  }
  const known = actual.versions.every(version => expected.versions.includes(version))
  return known && (sameJson(actual.policy, before.policy) || sameJson(actual.policy, expected.policy))
}

function entities(
  iam: Iam,
  arn: string,
  usage: 'PermissionsPolicy' | 'PermissionsBoundary',
  signal?: AbortSignal,
): Promise<Entity[]> {
  return iam.list(
    (client, call, Marker) =>
      client.send(new ListEntitiesForPolicyCommand({ PolicyArn: arn, PolicyUsageFilter: usage, Marker }), call),
    (response): Entity[] => [
      ...(response.PolicyUsers ?? []).map(user => ({ kind: 'user' as const, name: user.UserName, id: user.UserId })),
      ...(response.PolicyGroups ?? []).map(group => ({ kind: 'group' as const, name: group.GroupName, id: group.GroupId })),
      ...(response.PolicyRoles ?? []).map(role => ({ kind: 'role' as const, name: role.RoleName, id: role.RoleId })),
    ],
    signal,
  )
}

function identityOf(target: Target, key: PolicyKey, policy: Policy | undefined, value: string): PolicyIdentity {
  const result: PolicyIdentity = {
    arn: policy?.Arn ?? '',
    id: policy?.PolicyId ?? '',
    versionId: policy?.DefaultVersionId ?? '',
    sha256: digest(value),
  }
  if (
    !policyIdentitySchema.safeParse(result).success ||
    result.arn !== policyArn(target.accountId, target.connection, key) ||
    policy?.PolicyName !== policyName(target.connection, key) ||
    policy.Path !== POLICY_PATH ||
    policy.IsAttachable !== true ||
    policy.PermissionsBoundaryUsageCount !== 0
  ) {
    return fail('AWS_BOOTSTRAP_CONFLICT')
  }
  return result
}

/**
 * Observes one policy and whether it is attached to the operator. Null means
 * the policy is absent or, while propagating, not yet fully observable.
 */
async function snapshot(
  iam: Iam,
  binding: Binding,
  key: PolicyKey,
  signal?: AbortSignal,
  propagating = false,
): Promise<PolicySnapshot | null> {
  const arn = policyArn(binding.accountId, binding.connection, key)
  const found = await iam.find((client, call) => client.send(new GetPolicyCommand({ PolicyArn: arn }), call), signal)
  if (found === undefined) {
    return null
  }
  const policy = found.Policy
  if (!policy || !validVersionId(policy.DefaultVersionId)) {
    return fail('AWS_BOOTSTRAP_INSPECTION_FAILED')
  }
  const versionId = policy.DefaultVersionId
  const getVersion = (client: IAMClient, call: Call) =>
    client.send(new GetPolicyVersionCommand({ PolicyArn: arn, VersionId: versionId }), call)
  const fetched = propagating ? await iam.find(getVersion, signal) : await iam.send(getVersion, signal)
  if (fetched === undefined) {
    return null
  }
  if (fetched.PolicyVersion?.VersionId !== versionId || fetched.PolicyVersion.IsDefaultVersion !== true) {
    return fail('AWS_BOOTSTRAP_CONFLICT')
  }
  const observed = identityOf(binding, key, policy, normalize(fetched.PolicyVersion.Document))
  const tags = await iam.list(
    (client, call, Marker) => client.send(new ListPolicyTagsCommand({ PolicyArn: observed.arn, Marker }), call),
    response => response.Tags,
    signal,
  )
  if (!checkTags(tags, binding, propagating)) {
    return null
  }
  const users = await entities(iam, observed.arn, 'PermissionsPolicy', signal)
  const boundaries = await entities(iam, observed.arn, 'PermissionsBoundary', signal)
  if (
    boundaries.length !== 0 ||
    users.length > 1 ||
    users.some(
      entity =>
        entity.kind !== 'user' ||
        entity.name !== operatorName(binding.connection) ||
        entity.id !== binding.operator.userId,
    )
  ) {
    return fail('AWS_BOOTSTRAP_CONFLICT')
  }
  const count = policy.AttachmentCount
  if (count !== users.length) {
    return propagating && (count === 0 || count === 1) ? null : fail('AWS_BOOTSTRAP_CONFLICT')
  }
  const versions = await iam.list(
    (client, call, Marker) => client.send(new ListPolicyVersionsCommand({ PolicyArn: observed.arn, Marker }), call),
    response => response.Versions,
    signal,
  )
  if (
    versions.length === 0 ||
    versions.length > POLICY_LIMITS.maximumVersions ||
    versions.some(version => !validVersionId(version.VersionId) || typeof version.IsDefaultVersion !== 'boolean') ||
    new Set(versions.map(version => version.VersionId)).size !== versions.length ||
    versions.filter(version => version.IsDefaultVersion === true).length !== 1 ||
    !versions.some(version => version.VersionId === observed.versionId && version.IsDefaultVersion === true)
  ) {
    return fail('AWS_BOOTSTRAP_CONFLICT')
  }
  return {
    policy: observed,
    versions: versions.map(version => version.VersionId!).sort(),
    attached: users.length === 1,
  }
}

export async function absent(iam: Iam, target: Target): Promise<void> {
  for (const key of POLICY_KEYS) {
    const arn = policyArn(target.accountId, target.connection, key)
    if ((await iam.find((client, call) => client.send(new GetPolicyCommand({ PolicyArn: arn }), call))) !== undefined) {
      fail('AWS_BOOTSTRAP_CONFLICT')
    }
  }
}

async function observe(iam: Iam, binding: Binding, key: PolicyKey, bound: PolicyBinding | null): Promise<PolicySnapshot> {
  if (bound !== null && bound.arn !== policyArn(binding.accountId, binding.connection, key)) {
    return fail('AWS_BOOTSTRAP_OWNERSHIP_INVALID')
  }
  const observed = await snapshot(iam, binding, key)
  if (bound === null) {
    return observed === null ? emptySnapshot() : fail('AWS_BOOTSTRAP_CONFLICT')
  }
  if (!observed?.policy || observed.policy.arn !== bound.arn || observed.policy.id !== bound.id) {
    return fail('AWS_BOOTSTRAP_OWNERSHIP_INVALID')
  }
  return observed
}

/**
 * The binding authenticates a policy's identity, not its cached document.
 * Live content is observed so a different document can receive a new review.
 */
export async function inspect(
  iam: Iam,
  binding: Binding,
  bound: Readonly<Partial<PolicyMap<PolicyBinding | null>>>,
  loginState: 'present' | 'absent' = 'present',
): Promise<PermissionInspection> {
  const signIn = await operator.signInReview(iam)
  await operator.baseline(iam, binding, 'self', signIn, 'observed')
  const login = await operator.login(iam, binding)
  if ((login !== null) !== (loginState === 'present')) {
    return fail('AWS_BOOTSTRAP_CONFLICT')
  }
  return {
    signIn,
    login,
    policies: await policyMapAsync(key => observe(iam, binding, key, bound[key] ?? null)),
  }
}

async function requireInspection(iam: Iam, binding: Binding, before: PermissionInspection): Promise<void> {
  const actual = await inspect(
    iam,
    binding,
    policyMap(key => before.policies[key].policy),
    before.login === null ? 'absent' : 'present',
  )
  if (!sameJson(actual, before)) {
    fail('AWS_BOOTSTRAP_CONFLICT')
  }
}

export async function create(
  iam: Iam,
  binding: Binding,
  spec: PermissionEvidence,
  key: PolicyKey,
  before: PermissionInspection,
): Promise<PolicyIdentity> {
  if (before.policies[key].policy !== null || !isSpec(spec, binding.accountId, binding.connection)) {
    return fail('AWS_BOOTSTRAP_CONFLICT')
  }
  await requireInspection(iam, binding, before)
  const desired = spec.policies[key]
  const response = await iam.send((client, call) =>
    client.send(
      new CreatePolicyCommand({
        PolicyName: policyName(binding.connection, key),
        Path: POLICY_PATH,
        PolicyDocument: desired.document,
        Description: `Qiln single-host AWS ${key} authority`,
        Tags: ownerTags(binding),
      }),
      call,
    ),
  )
  const policy = response.Policy
  const created: PolicyIdentity = {
    arn: policy?.Arn ?? '',
    id: policy?.PolicyId ?? '',
    versionId: policy?.DefaultVersionId ?? '',
    sha256: desired.sha256,
  }
  if (
    !policyIdentitySchema.safeParse(created).success ||
    created.arn !== policyArn(binding.accountId, binding.connection, key) ||
    policy?.PolicyName !== policyName(binding.connection, key) ||
    policy.Path !== POLICY_PATH ||
    created.versionId !== 'v1'
  ) {
    return fail('AWS_BOOTSTRAP_VERIFICATION_FAILED')
  }
  return created
}

export async function attach(
  iam: Iam,
  binding: Binding,
  key: PolicyKey,
  before: PermissionInspection,
): Promise<PolicyIdentity> {
  const policy = before.policies[key].policy
  if (!policy) {
    return fail('AWS_BOOTSTRAP_CONFLICT')
  }
  await requireInspection(iam, binding, before)
  await iam.send((client, call) =>
    client.send(new AttachUserPolicyCommand({ UserName: operatorName(binding.connection), PolicyArn: policy.arn }), call),
  )
  return policy
}

export async function replace(
  iam: Iam,
  binding: Binding,
  spec: PermissionEvidence,
  key: PolicyKey,
  before: PermissionInspection,
): Promise<PolicyIdentity> {
  const previous = before.policies[key].policy
  if (!previous || !isSpec(spec, binding.accountId, binding.connection)) {
    return fail('AWS_BOOTSTRAP_CONFLICT')
  }
  await requireInspection(iam, binding, before)
  const retained = before.policies[key].versions
  if (retained.length >= POLICY_LIMITS.maximumVersions) {
    return fail('AWS_PERMISSION_VERSION_LIMIT')
  }
  const desired = spec.policies[key]
  const response = await iam.send((client, call) =>
    client.send(
      new CreatePolicyVersionCommand({ PolicyArn: previous.arn, PolicyDocument: desired.document, SetAsDefault: true }),
      call,
    ),
  )
  const version = response.PolicyVersion
  if (
    !version ||
    !validVersionId(version.VersionId) ||
    version.IsDefaultVersion !== true ||
    retained.includes(version.VersionId)
  ) {
    return fail('AWS_BOOTSTRAP_VERIFICATION_FAILED')
  }
  return {
    arn: previous.arn,
    id: previous.id,
    versionId: version.VersionId,
    sha256: desired.sha256,
  }
}

/**
 * Polls until the live state equals `expected`. Only the policy named by
 * `change` may still show its earlier state while the step propagates.
 */
export async function verify(
  iam: Iam,
  binding: Binding,
  expected: PermissionInspection,
  change: PolicyChange | null,
): Promise<void> {
  await iam.verify(async signal => {
    const arns = attachedPolicyArns(binding, expected.policies)
    if (!(await operator.baseline(iam, binding, 'self', expected.signIn, arns, signal, true))) {
      return false
    }
    if (!sameJson(await operator.login(iam, binding, signal), expected.login)) {
      return fail('AWS_BOOTSTRAP_CONFLICT')
    }
    let settled = true
    for (const key of POLICY_KEYS) {
      const actual = await snapshot(iam, binding, key, signal, true)
      const wanted = expected.policies[key]
      if (sameJson(actual, wanted) || (actual === null && wanted.policy === null)) {
        continue
      }
      if (change?.key === key && inTransit(actual, change.before, wanted)) {
        settled = false
        continue
      }
      return fail('AWS_BOOTSTRAP_CONFLICT')
    }
    return settled
  })
}

/**
 * One unpolled check that the live state equals the given snapshots.
 */
export async function confirm(
  iam: Iam,
  binding: Binding,
  signIn: PermissionInspection['signIn'],
  snapshots: PolicyMap<PolicySnapshot>,
  signal?: AbortSignal,
): Promise<void> {
  await operator.baseline(iam, binding, 'self', signIn, attachedPolicyArns(binding, snapshots), signal)
  for (const key of POLICY_KEYS) {
    if (!sameJson(await snapshot(iam, binding, key, signal), snapshots[key])) {
      fail('AWS_BOOTSTRAP_CONFLICT')
    }
  }
}
