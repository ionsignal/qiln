import {
  CreateLoginProfileCommand,
  CreateUserCommand,
  GetAccountPasswordPolicyCommand,
  ListMFADevicesCommand,
} from '@aws-sdk/client-iam'
import * as operator from './operator'
import * as policies from './policies'
import { fail, ownerTags, type Iam } from './client'
import { generatePassword, requireTerminal, reveal } from './password'
import { OPERATOR_PATH, operatorName } from '../operator'
import type { PolicyMap } from '../permission/keys'
import type { PolicySnapshot } from '../permission/policy'
import type { AwsIdentity } from '../types'
import type { Binding, PasswordReceipt, PolicyReview, Readiness, Target } from './types'

/**
 * Neither the user nor any of its policies may exist yet.
 */
export async function createOperator(iam: Iam, target: Target, signIn: PolicyReview): Promise<AwsIdentity> {
  await operator.requireReview(iam, signIn)
  await operator.absent(iam, target)
  await policies.absent(iam, target)
  const response = await iam.send((client, call) =>
    client.send(
      new CreateUserCommand({
        UserName: operatorName(target.connection),
        Path: OPERATOR_PATH,
        Tags: ownerTags(target),
      }),
      call,
    ),
  )
  return operator.identityOf(response.User, target)
}

async function minimumLength(iam: Iam): Promise<number> {
  const response = await iam.find((client, call) => client.send(new GetAccountPasswordPolicyCommand({}), call))
  if (response === undefined) {
    return 8
  }
  const minimum = response.PasswordPolicy?.MinimumPasswordLength
  if (typeof minimum !== 'number' || !Number.isSafeInteger(minimum) || minimum < 6 || minimum > 128) {
    return fail('AWS_BOOTSTRAP_INSPECTION_FAILED')
  }
  return minimum
}

/**
 * The password never leaves this process: `retain` persists only the creation
 * receipt, and the terminal write follows that acknowledgment.
 */
export async function issuePassword(
  iam: Iam,
  binding: Binding,
  signIn: PolicyReview,
  snapshots: PolicyMap<PolicySnapshot>,
  retain: (receipt: PasswordReceipt) => Promise<void>,
): Promise<PasswordReceipt> {
  requireTerminal()
  const minimum = await minimumLength(iam)
  await policies.confirm(iam, binding, signIn, snapshots)
  await operator.noLogin(iam, binding)
  const userName = operatorName(binding.connection)
  const initialPassword = generatePassword(minimum)
  const response = await iam.send((client, call) =>
    client.send(
      new CreateLoginProfileCommand({ UserName: userName, Password: initialPassword, PasswordResetRequired: true }),
      call,
    ),
  )
  const created = operator.loginFrom(response.LoginProfile, userName)
  if (created?.passwordResetRequired !== true) {
    return fail('AWS_BOOTSTRAP_PASSWORD_UNAVAILABLE')
  }
  const receipt: PasswordReceipt = { createdAt: created.createdAt, delivered: false }
  await retain(receipt)
  await reveal(initialPassword, { accountId: binding.accountId, operatorName: userName })
  return { ...receipt, delivered: true }
}

export async function verifyPassword(iam: Iam, binding: Binding, receipt: PasswordReceipt): Promise<void> {
  if (!receipt.delivered) {
    return fail('AWS_BOOTSTRAP_PASSWORD_UNAVAILABLE')
  }
  await iam.verify(async signal => {
    const actual = await operator.login(iam, binding, signal)
    if (!actual) {
      return false
    }
    if (actual.createdAt !== receipt.createdAt) {
      return fail('AWS_BOOTSTRAP_CONFLICT')
    }
    return true
  })
}

export async function readiness(
  iam: Iam,
  binding: Binding,
  signIn: PolicyReview,
  snapshots: PolicyMap<PolicySnapshot>,
  receipt: PasswordReceipt,
): Promise<Readiness> {
  if (!receipt.delivered) {
    return fail('AWS_BOOTSTRAP_PASSWORD_UNAVAILABLE')
  }
  await policies.confirm(iam, binding, signIn, snapshots)
  const userName = operatorName(binding.connection)
  const devices = await iam.list(
    (client, call, Marker) => client.send(new ListMFADevicesCommand({ UserName: userName, Marker }), call),
    response => response.MFADevices,
  )
  if (
    devices.some(
      device => device.UserName !== userName || typeof device.SerialNumber !== 'string' || device.SerialNumber === '',
    ) ||
    new Set(devices.map(device => device.SerialNumber)).size !== devices.length
  ) {
    return fail('AWS_BOOTSTRAP_CONFLICT')
  }
  const login = await operator.login(iam, binding)
  if (!login || login.createdAt !== receipt.createdAt) {
    return fail('AWS_BOOTSTRAP_CONFLICT')
  }
  if (login.passwordResetRequired === null) {
    return fail('AWS_BOOTSTRAP_READINESS_UNKNOWN')
  }
  return {
    passwordResetRequired: login.passwordResetRequired,
    mfaDevices: devices.length,
    accessKeys: 0,
  }
}

export async function verifyOnboarding(
  iam: Iam,
  binding: Binding,
  signIn: PolicyReview,
  snapshots: PolicyMap<PolicySnapshot>,
  receipt: PasswordReceipt,
): Promise<void> {
  const state = await readiness(iam, binding, signIn, snapshots, receipt)
  if (state.passwordResetRequired !== false || state.accessKeys !== 0) {
    fail('AWS_BOOTSTRAP_CONFLICT')
  }
}
