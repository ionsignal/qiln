import {
  CapsuleChannelErrorCode,
  GlobalError,
  GlobalErrorCode,
  toCapsuleCommandFailure,
  type CapsuleCommandFailure,
  type CapsuleCommandHandlerOptions,
} from '@qiln/core/server'
import { IncusError } from '../errors'

const incusCodes = {
  VALIDATION_ERROR: CapsuleChannelErrorCode.BAD_REQUEST,
  NOT_FOUND: CapsuleChannelErrorCode.NOT_FOUND,
  CONFLICT: CapsuleChannelErrorCode.CONFLICT,
  FORBIDDEN: CapsuleChannelErrorCode.FORBIDDEN,
  TRANSPORT_ERROR: CapsuleChannelErrorCode.TRANSPORT_ERROR,
  API_ERROR: CapsuleChannelErrorCode.INTERNAL_ERROR,
} satisfies Record<IncusError['code'], CapsuleChannelErrorCode>

const globalCodes = {
  [GlobalErrorCode.BAD_REQUEST]: CapsuleChannelErrorCode.BAD_REQUEST,
  [GlobalErrorCode.UNAUTHORIZED]: CapsuleChannelErrorCode.UNAUTHORIZED,
  [GlobalErrorCode.FORBIDDEN]: CapsuleChannelErrorCode.FORBIDDEN,
  [GlobalErrorCode.NOT_FOUND]: CapsuleChannelErrorCode.NOT_FOUND,
  [GlobalErrorCode.CONFLICT]: CapsuleChannelErrorCode.CONFLICT,
  [GlobalErrorCode.TIMEOUT]: CapsuleChannelErrorCode.TIMEOUT,
  [GlobalErrorCode.INTERNAL_ERROR]: CapsuleChannelErrorCode.INTERNAL_ERROR,
} satisfies Record<GlobalErrorCode, CapsuleChannelErrorCode>

/**
 * Maps privileged worker/runtime failures into the Capsule Channel failure
 * model. A public catalog reason travels with the failure so the Host can
 * present a rejection without exposing provider diagnostics.
 */
export function mapWorkerCapsuleCommandError(error: unknown): CapsuleCommandFailure {
  if (error instanceof IncusError) {
    return {
      code: incusCodes[error.code],
      message: error.message,
      details: { message: error.message, details: error.details },
      reason: error.reason,
    }
  }
  if (error instanceof GlobalError) {
    return {
      code: globalCodes[error.code],
      message: error.message,
      details: { message: error.message, code: error.code, details: error.details },
    }
  }
  return toCapsuleCommandFailure(error, 'Internal capsule branch runtime error.')
}

/**
 * Shared registration options for every capsule command handler.
 */
export const commandOptions: CapsuleCommandHandlerOptions = {
  mapError: mapWorkerCapsuleCommandError,
}
