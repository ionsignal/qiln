import { CapsuleChannelErrorCode, type CapsuleCommandFailure } from '@qiln/core/server'
import { IncusError } from '../../errors'
import type { ChannelHandlerDependencies } from '../types'

function mapSshAuthorizedKeysSyncError(error: unknown): CapsuleCommandFailure {
  if (error instanceof IncusError) {
    switch (error.code) {
      case 'VALIDATION_ERROR':
        return {
          code: CapsuleChannelErrorCode.BAD_REQUEST,
          message: 'Capsule SSH authorized-key synchronization request was invalid.',
        }
      case 'NOT_FOUND':
        return {
          code: CapsuleChannelErrorCode.NOT_FOUND,
          message: 'Capsule SSH authorized-key synchronization target was not found.',
        }
      case 'CONFLICT':
        return {
          code: CapsuleChannelErrorCode.CONFLICT,
          message: 'Capsule SSH authorized-key synchronization failed a safety check.',
        }
      case 'FORBIDDEN':
        return {
          code: CapsuleChannelErrorCode.FORBIDDEN,
          message: 'Capsule SSH authorized-key synchronization was forbidden.',
        }
      case 'TRANSPORT_ERROR':
        return {
          code: CapsuleChannelErrorCode.TRANSPORT_ERROR,
          message: 'Capsule SSH authorized-key synchronization could not reach the capsule runtime.',
        }
      case 'API_ERROR':
      default:
        return {
          code: CapsuleChannelErrorCode.INTERNAL_ERROR,
          message: 'Capsule SSH authorized-key synchronization failed.',
        }
    }
  }
  return {
    code: CapsuleChannelErrorCode.INTERNAL_ERROR,
    message: 'Capsule SSH authorized-key synchronization failed.',
  }
}

/**
 * Registers the private Worker authorized-key synchronization responder.
 *
 * Detailed failures remain in Worker logs. Replies contain no key lines,
 * canonical file bytes, digests, provider payloads, or host paths.
 */
export function registerSshAuthorizedKeysSyncHandler({
  channel,
  sshAuthorizedKeys,
}: ChannelHandlerDependencies): void {
  channel.handleSshAuthorizedKeysSync(
    async input => {
      try {
        return await sshAuthorizedKeys.synchronize(input)
      } catch (error: unknown) {
        console.error(`[SshAuthorizedKeysSyncHandler] Failed to synchronize capsule '${input.capsuleId}'.`, error)
        throw error
      }
    },
    {
      mapError: mapSshAuthorizedKeysSyncError,
    },
  )
}
