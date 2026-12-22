import { TRPCError } from '@trpc/server'
import {
  CapsuleChannelError,
  CapsuleChannelErrorCode,
  GlobalError,
  GlobalErrorCode,
  describeCapsuleFailure,
} from '@qiln/core/server'

type TRPCCode = TRPCError['code']

/**
 * Client-facing text is fixed per category so Worker and provider diagnostics
 * never reach the browser. Timeouts and infrastructure failures cannot prove
 * that a mutation had no effect, so they direct the user to refresh state.
 */
const messages = {
  BAD_REQUEST: 'The request was invalid.',
  UNAUTHORIZED: 'Authentication is required.',
  FORBIDDEN: 'You do not have permission to perform this action.',
  NOT_FOUND: 'The requested resource was not found or is not accessible.',
  CONFLICT: 'The request conflicts with the current state. Review the capsule state and try again.',
  TIMEOUT: 'The request timed out and its outcome is unconfirmed. Refresh state before retrying.',
} as const satisfies Partial<Record<TRPCCode, string>>

const codes: Partial<Record<GlobalErrorCode | CapsuleChannelErrorCode, keyof typeof messages>> = {
  [GlobalErrorCode.BAD_REQUEST]: 'BAD_REQUEST',
  [GlobalErrorCode.UNAUTHORIZED]: 'UNAUTHORIZED',
  [GlobalErrorCode.FORBIDDEN]: 'FORBIDDEN',
  [GlobalErrorCode.NOT_FOUND]: 'NOT_FOUND',
  [GlobalErrorCode.CONFLICT]: 'CONFLICT',
  [GlobalErrorCode.TIMEOUT]: 'TIMEOUT',
  [CapsuleChannelErrorCode.BAD_REQUEST]: 'BAD_REQUEST',
  [CapsuleChannelErrorCode.UNAUTHORIZED]: 'UNAUTHORIZED',
  [CapsuleChannelErrorCode.FORBIDDEN]: 'FORBIDDEN',
  [CapsuleChannelErrorCode.NOT_FOUND]: 'NOT_FOUND',
  [CapsuleChannelErrorCode.CONFLICT]: 'CONFLICT',
  [CapsuleChannelErrorCode.TIMEOUT]: 'TIMEOUT',
}

/**
 * Centralized error handler for the QilnEngine tRPC boundary.
 *
 * Infrastructure-specific Worker errors cross the Capsule Channel as validated
 * `CapsuleChannelError` instances. The Engine does not depend on Incus error
 * classes or provider implementation details. The original message is logged
 * here because the client receives only fixed text, or the catalog message of
 * a public rejection reason. The original error stays the cause so the Host
 * error formatter can project that reason's complete failure.
 */
export function handleEngineError(error: unknown): never {
  if (error instanceof TRPCError) {
    throw error
  }
  if (error instanceof CapsuleChannelError || error instanceof GlobalError) {
    const code = codes[error.code]
    if (code !== undefined) {
      console.warn(`[QilnEngine] ${code}: ${error.message}`)
      const reason = error instanceof CapsuleChannelError ? error.reason : undefined
      const message = reason === undefined ? messages[code] : describeCapsuleFailure(reason, new Date()).message
      throw new TRPCError({ code, message, cause: error })
    }
  }
  console.error('[QilnEngine] Request failed:', error)
  const unreachable = error instanceof CapsuleChannelError && error.code === CapsuleChannelErrorCode.TRANSPORT_ERROR
  throw new TRPCError({
    code: 'INTERNAL_SERVER_ERROR',
    message: unreachable
      ? 'The capsule service could not be reached. Refresh state before retrying.'
      : 'An internal error occurred. Refresh state before retrying.',
    cause: error,
  })
}

/**
 * Runs one Engine call and translates its failures into client-safe tRPC errors.
 */
export async function execute<TResult>(action: () => Promise<TResult>): Promise<TResult> {
  try {
    return await action()
  } catch (error: unknown) {
    handleEngineError(error)
  }
}
