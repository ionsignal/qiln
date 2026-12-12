import { IAMClient } from '@aws-sdk/client-iam'
import { AWS_SPEC } from '../spec'
import { Iam } from './client'
import { childContext } from './journal'
import { retainPassword } from './password'
import { isSpec } from '../permission/spec'
import { InstallerError } from '../../diagnostic/error'
import { invalidPermission } from '../permission/invalid'
import { accept } from '../primitives'
import { caller, configuration, credentials, expiresAt } from '../auth/credentials'
import { POLICY_KEYS, policyMap, type PolicyKey } from '../permission/keys'
import { authorize, expectation, plan, position } from './transitions'
import * as onboarding from './onboarding'
import * as operator from './operator'
import * as policies from './policies'
import {
  rootIdentitySchema,
  type Binding,
  type Mutation,
  type MutationResult,
  type Pending,
  type RootIdentity,
  type RootInspection,
  type Target,
} from './types'
import type { AwsConnection } from '../types'
import type { Request, Result } from './protocol'

function rootIdentity(value: { accountId: unknown; arn: unknown; userId: unknown }): RootIdentity {
  const identity = accept(rootIdentitySchema, {
    accountId: value.accountId,
    arn: value.arn,
  })
  if (identity === null || value.userId !== identity.accountId) {
    throw new InstallerError({
      code: 'AWS_ROOT_REQUIRED',
    })
  }
  return identity
}

function target(record: Pending, accountId: string): Target {
  return {
    accountId,
    connection: record.name,
    creationId: record.creationId,
  }
}

function operatorBinding(record: Pending): Binding {
  if (!record.operator || record.accountId === null) {
    return invalidPermission()
  }
  return {
    ...target(record, record.accountId),
    operator: record.operator,
  }
}

function approved(record: Pending) {
  const { approval, accountId } = record
  if (!approval || accountId === null || !isSpec(approval.permission, accountId, record.name)) {
    return invalidPermission()
  }
  return { approval, accountId }
}

function policyKey(mutation: Mutation): PolicyKey {
  return mutation.key ?? invalidPermission()
}

async function inspect(
  iam: Iam,
  record: Pending,
  connection: AwsConnection | null,
  root: RootInspection,
): Promise<Result> {
  if (record.kind === 'onboard') {
    const intended = target(record, root.identity.accountId)
    await operator.absent(iam, intended)
    await policies.absent(iam, intended)
    return {
      kind: 'inspection',
      inspection: { root, signIn: await operator.signInReview(iam), before: null },
    }
  }
  const authority = connection?.authority
  if (authority?.kind !== 'created') {
    return invalidPermission()
  }
  const bound = authority.policies
  const before = await policies.inspect(iam, operatorBinding(record), bound)
  if (POLICY_KEYS.some(key => bound[key] !== undefined && !before.policies[key].attached)) {
    throw new InstallerError({
      code: 'AWS_BOOTSTRAP_CONFLICT',
    })
  }
  return {
    kind: 'inspection',
    inspection: { root, signIn: before.signIn, before },
  }
}

async function mutate(iam: Iam, record: Pending, signal: AbortSignal): Promise<MutationResult> {
  const { approval, accountId } = approved(record)
  const mutation = record.mutation ?? invalidPermission()
  const signIn = approval.inspection.signIn
  if (mutation.action === 'create-user') {
    return {
      kind: 'operator',
      identity: await onboarding.createOperator(iam, target(record, accountId), signIn),
    }
  }
  const binding = operatorBinding(record)
  const index = position(record)
  switch (mutation.action) {
    case 'attach-signin':
      await operator.attachSignIn(iam, binding, signIn)
      return {
        kind: 'done',
        action: 'attach-signin',
      }
    case 'grant-self':
      await operator.grantSelf(iam, binding, signIn)
      return {
        kind: 'done',
        action: 'grant-self',
      }
    case 'create-policy': {
      const key = policyKey(mutation)
      return {
        kind: 'policy',
        action: 'create-policy',
        key,
        policy: await policies.create(iam, binding, approval.permission, key, expectation(record, index)),
      }
    }
    case 'attach-policy': {
      const key = policyKey(mutation)
      return {
        kind: 'policy',
        action: 'attach-policy',
        key,
        policy: await policies.attach(iam, binding, key, expectation(record, index)),
      }
    }
    case 'replace-policy': {
      const key = policyKey(mutation)
      return {
        kind: 'policy',
        action: 'replace-policy',
        key,
        policy: await policies.replace(iam, binding, approval.permission, key, expectation(record, index)),
      }
    }
    case 'password':
      return {
        kind: 'password',
        receipt: await onboarding.issuePassword(iam, binding, signIn, expectation(record, index).policies, receipt =>
          retainPassword(record.id, mutation.id, receipt, signal),
        ),
      }
  }
}

async function verifyMutation(iam: Iam, record: Pending): Promise<MutationResult> {
  const mutation = record.mutation
  const returned = mutation?.returned
  if (!mutation || !returned) {
    return invalidPermission()
  }
  const { signIn } = approved(record).approval.inspection
  const binding = operatorBinding(record)
  const index = position(record)
  switch (mutation.action) {
    case 'create-user':
      if (returned.kind !== 'operator') {
        return invalidPermission()
      }
      await operator.verifyStage(iam, binding, signIn, 'empty')
      break
    case 'attach-signin':
      if (returned.kind !== 'done' || returned.action !== 'attach-signin') {
        return invalidPermission()
      }
      await operator.verifyStage(iam, binding, signIn, 'signin')
      break
    case 'grant-self':
      if (returned.kind !== 'done' || returned.action !== 'grant-self') {
        return invalidPermission()
      }
      await operator.verifyStage(iam, binding, signIn, 'self')
      break
    case 'create-policy':
    case 'attach-policy':
    case 'replace-policy': {
      const key = policyKey(mutation)
      await policies.verify(iam, binding, expectation(record, index + 1), {
        key,
        before: expectation(record, index).policies[key],
      })
      break
    }
    case 'password':
      if (returned.kind !== 'password') {
        return invalidPermission()
      }
      await policies.confirm(iam, binding, signIn, expectation(record, index).policies)
      await onboarding.verifyPassword(iam, binding, returned.receipt)
      break
  }
  return returned
}

async function verify(iam: Iam, record: Pending): Promise<Result> {
  approved(record)
  const binding = operatorBinding(record)
  const expected = expectation(record, plan(record).length)
  if (record.kind === 'onboard') {
    if (!record.password) {
      return invalidPermission()
    }
    await onboarding.verifyOnboarding(iam, binding, expected.signIn, expected.policies, record.password)
  } else {
    await policies.verify(iam, binding, expected, null)
  }
  return {
    kind: 'verified',
    policies: policyMap(key => expected.policies[key].policy ?? invalidPermission()),
  }
}

export async function execute(request: Request): Promise<Result> {
  const signal = AbortSignal.timeout(AWS_SPEC.iam.requestTimeoutMs - 5_000)
  const { record, connection } = await childContext()
  authorize(record, request)
  const resolved = await credentials(record.region)
  const identity = rootIdentity(await caller(resolved, record.region, signal))
  if (record.accountId !== null && record.accountId !== identity.accountId) {
    throw new InstallerError({
      code: 'AWS_IDENTITY_MISMATCH',
    })
  }
  const client = new IAMClient({
    ...configuration(record.region),
    credentials: resolved,
  })
  try {
    const iam = new Iam(client, signal)
    const mfaConfigured = await operator.accountMfa(iam)
    if (request.kind === 'inspect') {
      return await inspect(iam, record, connection, { identity, expiresAt: expiresAt(resolved), mfaConfigured })
    }
    if (!mfaConfigured) {
      throw new InstallerError({
        code: 'AWS_ROOT_MFA_REQUIRED',
      })
    }
    switch (request.kind) {
      case 'mutate':
        return {
          ...(await mutate(iam, record, signal)),
        }
      case 'verify-mutation':
        return await verifyMutation(iam, record)
      case 'readiness': {
        const { approval } = approved(record)
        if (!record.password) {
          return invalidPermission()
        }
        return {
          kind: 'readiness',
          readiness: await onboarding.readiness(
            iam,
            operatorBinding(record),
            approval.inspection.signIn,
            expectation(record, plan(record).length).policies,
            record.password,
          ),
        }
      }
      case 'verify':
        return await verify(iam, record)
    }
  } finally {
    client.destroy()
  }
}
