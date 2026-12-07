import { z } from 'zod'
import {
  SshAccessEnableInputSchema,
  SshAccessInitializeInputSchema,
  SshAccessMutationOutputSchema,
  SshAccessRevokeInputSchema,
} from '../../../../schemas/ssh'
import { TargetOwnerSchema, TargetType } from '../../targets'
import { defineCapsuleCommand } from '../../definitions'
import type { input, output } from 'zod'
import type { CapsuleCommandDefinition } from '../../definitions'

const SSH_ACCESS_CONTROL_TIMEOUT_MS = 60_000

/**
 * Private Worker-to-SSH access-control commands.
 *
 * The SSH authority owns key registration, grants, access fences, tickets, and
 * relays. Worker callers supply only owner-targeted capsule identities plus the
 * lifecycle reason represented by the command. Destroy revocation additionally
 * identifies the durable destroy operation authorizing it.
 *
 * SSH handlers must independently prove capsule ownership, access-fence state,
 * lifecycle eligibility, and relay closure.
 */
export const CapsuleSshAccessCommandName = {
  ACCESS_INITIALIZE: 'capsule.ssh.access.initialize',
  ACCESS_ENABLE: 'capsule.ssh.access.enable',
  ACCESS_REVOKE: 'capsule.ssh.access.revoke',
} as const

export type CapsuleSshAccessCommandName = (typeof CapsuleSshAccessCommandName)[keyof typeof CapsuleSshAccessCommandName]

export const CapsuleSshAccessCommandNameValues = [
  CapsuleSshAccessCommandName.ACCESS_INITIALIZE,
  CapsuleSshAccessCommandName.ACCESS_ENABLE,
  CapsuleSshAccessCommandName.ACCESS_REVOKE,
] as const

const owner = { target: TargetOwnerSchema }

export const CapsuleSshAccessInitializeInputSchema = SshAccessInitializeInputSchema.extend(owner).strict()
export const CapsuleSshAccessEnableInputSchema = SshAccessEnableInputSchema.extend(owner).strict()
export const CapsuleSshAccessRevokeInputSchema = z.discriminatedUnion('reason', [
  SshAccessRevokeInputSchema.options[0].extend(owner).strict(),
  SshAccessRevokeInputSchema.options[1].extend(owner).strict(),
])
export const CapsuleSshAccessMutationOutputSchema = SshAccessMutationOutputSchema

export type CapsuleSshAccessInitializeInput = input<typeof CapsuleSshAccessInitializeInputSchema>
export type CapsuleSshAccessInitialize = output<typeof CapsuleSshAccessInitializeInputSchema>

export type CapsuleSshAccessEnableInput = input<typeof CapsuleSshAccessEnableInputSchema>
export type CapsuleSshAccessEnable = output<typeof CapsuleSshAccessEnableInputSchema>

export type CapsuleSshAccessRevokeInput = input<typeof CapsuleSshAccessRevokeInputSchema>
export type CapsuleSshAccessRevoke = output<typeof CapsuleSshAccessRevokeInputSchema>

export type CapsuleSshAccessMutationOutput = output<typeof CapsuleSshAccessMutationOutputSchema>

export const CapsuleSshAccessCommandDefinitions = {
  [CapsuleSshAccessCommandName.ACCESS_INITIALIZE]: defineCapsuleCommand({
    kind: 'capsule.command',
    name: CapsuleSshAccessCommandName.ACCESS_INITIALIZE,
    inputSchema: CapsuleSshAccessInitializeInputSchema,
    outputSchema: CapsuleSshAccessMutationOutputSchema,
    timeoutMs: SSH_ACCESS_CONTROL_TIMEOUT_MS,
    target: {
      type: TargetType.OWNER,
      resolve(payload: CapsuleSshAccessInitialize) {
        return payload.target
      },
    },
  }),
  [CapsuleSshAccessCommandName.ACCESS_ENABLE]: defineCapsuleCommand({
    kind: 'capsule.command',
    name: CapsuleSshAccessCommandName.ACCESS_ENABLE,
    inputSchema: CapsuleSshAccessEnableInputSchema,
    outputSchema: CapsuleSshAccessMutationOutputSchema,
    timeoutMs: SSH_ACCESS_CONTROL_TIMEOUT_MS,
    target: {
      type: TargetType.OWNER,
      resolve(payload: CapsuleSshAccessEnable) {
        return payload.target
      },
    },
  }),
  [CapsuleSshAccessCommandName.ACCESS_REVOKE]: defineCapsuleCommand({
    kind: 'capsule.command',
    name: CapsuleSshAccessCommandName.ACCESS_REVOKE,
    inputSchema: CapsuleSshAccessRevokeInputSchema,
    outputSchema: CapsuleSshAccessMutationOutputSchema,
    timeoutMs: SSH_ACCESS_CONTROL_TIMEOUT_MS,
    target: {
      type: TargetType.OWNER,
      resolve(payload: CapsuleSshAccessRevoke) {
        return payload.target
      },
    },
  }),
} as const satisfies Record<CapsuleSshAccessCommandName, CapsuleCommandDefinition>
