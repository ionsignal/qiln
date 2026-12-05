import { TRPCError } from '@trpc/server'
import { CapsuleChannelError, CapsuleChannelErrorCode, GlobalError, GlobalErrorCode } from '@qiln/core/server'

type TRPCCode = TRPCError['code']

const globalErrorCodes: Partial<Record<GlobalErrorCode, TRPCCode>> = {
  [GlobalErrorCode.BAD_REQUEST]: 'BAD_REQUEST',
  [GlobalErrorCode.UNAUTHORIZED]: 'UNAUTHORIZED',
  [GlobalErrorCode.FORBIDDEN]: 'FORBIDDEN',
  [GlobalErrorCode.NOT_FOUND]: 'NOT_FOUND',
  [GlobalErrorCode.CONFLICT]: 'CONFLICT',
  [GlobalErrorCode.TIMEOUT]: 'TIMEOUT',
}

const channelErrorCodes: Partial<Record<CapsuleChannelErrorCode, TRPCCode>> = {
  [CapsuleChannelErrorCode.BAD_REQUEST]: 'BAD_REQUEST',
  [CapsuleChannelErrorCode.UNAUTHORIZED]: 'UNAUTHORIZED',
  [CapsuleChannelErrorCode.FORBIDDEN]: 'FORBIDDEN',
  [CapsuleChannelErrorCode.NOT_FOUND]: 'NOT_FOUND',
  [CapsuleChannelErrorCode.CONFLICT]: 'CONFLICT',
  [CapsuleChannelErrorCode.TIMEOUT]: 'TIMEOUT',
}

function handleGlobalError(error: GlobalError): never {
  const code = globalErrorCodes[error.code]
  if (code) {
    throw new TRPCError({ code, message: error.message, cause: error })
  }
  console.error(`[QilnEngine] Global Error (${error.code}):`, error.message, error.details ?? '')
  throw new TRPCError({
    code: 'INTERNAL_SERVER_ERROR',
    message: 'An internal infrastructure error occurred.',
    cause: error,
  })
}

function handleCapsuleChannelError(error: CapsuleChannelError): never {
  const code = channelErrorCodes[error.code]
  if (code) {
    throw new TRPCError({ code, message: error.message, cause: error })
  }
  const transport = error.code === CapsuleChannelErrorCode.TRANSPORT_ERROR
  console.error(
    transport ? '[QilnEngine] Capsule Channel transport error:' : '[QilnEngine] Capsule Channel internal error:',
    error.message,
    error.details ?? '',
  )
  throw new TRPCError({
    code: 'INTERNAL_SERVER_ERROR',
    message: transport
      ? 'Failed to communicate with the capsule channel.'
      : 'An internal capsule channel error occurred.',
    cause: error,
  })
}

/**
 * Centralized error handler for the QilnEngine tRPC boundary.
 *
 * Infrastructure-specific Worker errors cross the Capsule Channel as validated
 * `CapsuleChannelError` instances. The Engine does not depend on Incus error
 * classes or provider implementation details.
 */
export function handleEngineError(error: unknown): never {
  if (error instanceof TRPCError) {
    throw error
  }
  if (error instanceof CapsuleChannelError) {
    handleCapsuleChannelError(error)
  }
  if (error instanceof GlobalError) {
    handleGlobalError(error)
  }
  console.error('[QilnEngine] Unexpected Error:', error)
  throw new TRPCError({
    code: 'INTERNAL_SERVER_ERROR',
    message: 'An unexpected error occurred.',
    cause: error instanceof Error ? error : undefined,
  })
}
