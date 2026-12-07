import { CapsuleSshAccessCommandName, type CapsuleCommandHandlerOptions, type CapsuleChannel } from '@qiln/core/server'
import { mapSshCommandError } from './errors'
import type { SshPolicy } from '../policy'

/**
 * Registers SSH-authoritative lifecycle access handlers.
 *
 * These handlers use the owner identity encoded into the trusted private NATS
 * command target. They do not accept owner IDs independently from the payload.
 */
export function registerSshAccessHandlers(channel: CapsuleChannel, policy: SshPolicy): void {
  const options: CapsuleCommandHandlerOptions = {
    queue: 'qiln-ssh-host-policy',
    mapError: mapSshCommandError,
  }

  channel.handle(
    CapsuleSshAccessCommandName.ACCESS_INITIALIZE,
    async input => {
      return await policy.initializeAccess(input.target.id, input.capsuleId, input.reason)
    },
    options,
  )

  channel.handle(
    CapsuleSshAccessCommandName.ACCESS_ENABLE,
    async input => {
      return await policy.enableAccess(input.target.id, input.capsuleId)
    },
    options,
  )

  channel.handle(
    CapsuleSshAccessCommandName.ACCESS_REVOKE,
    async input => {
      const { target, ...revocation } = input
      return await policy.revokeAccess(target.id, revocation)
    },
    options,
  )
}
