import { InstallerError, type InstallerErrorCode } from '../../diagnostic/error'
import { isRecord } from '../../guards'
import { COMMON_CODES, type CommonCode, type Failure } from './protocol'

type Names<Code extends InstallerErrorCode> = Readonly<Record<string, Failure<Code>>>

export function rejected<Code extends InstallerErrorCode>(code: Code): Failure<Code> {
  return {
    code,
    certainty: 'rejected',
  }
}

export function uncertain<Code extends InstallerErrorCode>(code: Code): Failure<Code> {
  return {
    code,
    certainty: 'uncertain',
  }
}

/**
 * Provider refusals that happen before any effect. Throttles, timeouts, and
 * unknown names are deliberately absent: they do not prove that nothing ran.
 */
const COMMON_NAMES: Names<CommonCode> = {
  CredentialsProviderError: rejected('AWS_AUTH_FAILED'),
  ExpiredToken: rejected('AWS_AUTH_EXPIRED'),
  ExpiredTokenException: rejected('AWS_AUTH_EXPIRED'),
  InvalidClientTokenId: rejected('AWS_AUTH_FAILED'),
  UnrecognizedClientException: rejected('AWS_AUTH_FAILED'),
  AccessDenied: rejected('AWS_ACCESS_DENIED'),
  AccessDeniedException: rejected('AWS_ACCESS_DENIED'),
  UnauthorizedOperation: rejected('AWS_ACCESS_DENIED'),
}

function lookup<Code extends InstallerErrorCode>(names: Names<Code>, name: string): Failure<Code> | undefined {
  return Object.hasOwn(names, name) ? names[name] : undefined
}

export interface ClassifierOptions<Extra extends InstallerErrorCode> {
  codes: readonly Extra[]
  names?: Names<Extra>
  refused?: readonly InstallerErrorCode[]
  fallback?: CommonCode | Extra
}

/**
 * Only allowlisted classifications leave the credential process. Provider
 * messages, request objects, and credential values are never returned.
 */
export function classifier<Extra extends InstallerErrorCode>(options: ClassifierOptions<Extra>) {
  const { names = {}, refused = [], fallback = 'AWS_REQUEST_FAILED' } = options
  const codes: readonly InstallerErrorCode[] = [...COMMON_CODES, ...options.codes]
  const allowed = (code: InstallerErrorCode): code is CommonCode | Extra => codes.includes(code)
  return (error: unknown): Failure<CommonCode | Extra> => {
    if (error instanceof InstallerError && allowed(error.code)) {
      return refused.includes(error.code) ? rejected(error.code) : uncertain(error.code)
    }
    const name = isRecord(error) && typeof error.name === 'string' ? error.name : ''
    return lookup(names, name) ?? lookup(COMMON_NAMES, name) ?? uncertain(fallback)
  }
}
