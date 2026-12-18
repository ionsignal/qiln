import { detailsFromUnknown, isRecord } from '@qiln/core/server'
import { IncusError } from '../../../errors'
import { IncusResponseSchema, type IncusOperation, type IncusResponse } from '../schemas/response'
import type { Response } from 'undici'

const REQUEST_REJECTIONS = new Set([400, 401, 403, 404, 405, 409, 412, 422])

export interface IncusParsedResponse {
  envelope: IncusResponse
  etag?: string
}

export interface IncusResponseParseOptions {
  path: string
  method: string
  mutation?: boolean
}

function providerErrorCode(code: number): IncusError['code'] {
  if (code === 404) {
    return 'NOT_FOUND'
  }
  if (code === 401 || code === 403) {
    return 'FORBIDDEN'
  }
  if (code === 409) {
    return 'CONFLICT'
  }
  return 'API_ERROR'
}

function unconfirmed(options: IncusResponseParseOptions, status: number): Record<string, unknown> {
  return {
    path: options.path,
    method: options.method,
    status,
    uncertainProviderOutcome: options.mutation === true,
    terminalProviderStateObserved: false,
  }
}

function assertHttpAgreement(response: Response, envelope: IncusResponse, options: IncusResponseParseOptions): void {
  const status = response.status
  const agrees =
    envelope.type === 'sync'
      ? status === 200 || status === 201
      : envelope.type === 'async'
        ? status === 202
        : envelope.error_code === status
  if (agrees) {
    return
  }
  throw new IncusError('Incus response envelope does not agree with its HTTP status.', 'VALIDATION_ERROR', {
    ...unconfirmed(options, status),
    envelopeType: envelope.type,
    ...(envelope.type === 'error' ? { errorCode: envelope.error_code } : {}),
  })
}

/**
 * Returns true only when an Incus error contains positive evidence that the
 * provider reached a terminal failure state.
 *
 * Mutation callers must not infer certainty from the error class or code. A
 * validation, conflict, authorization, or API error may still originate from a
 * malformed or otherwise ambiguous mutation response. Every other mutation
 * failure leaves the provider outcome uncertain.
 */
export function isObservedTerminalProviderFailure(error: unknown): error is IncusError {
  if (!(error instanceof IncusError) || !isRecord(error.details)) {
    return false
  }
  return error.details.terminalProviderStateObserved === true && error.details.uncertainProviderOutcome === false
}

/**
 * Returns true only for a positively observed Incus resource-not-found. Absence
 * must never be inferred from a missing operation record or any other failure.
 */
export function isProviderNotFound(error: unknown): boolean {
  return isObservedTerminalProviderFailure(error) && error.code === 'NOT_FOUND'
}

/**
 * Envelope validation and HTTP agreement precede outcome classification.
 * Failure to read the response never proves that a write had no effect.
 */
export async function parseIncusResponse(
  response: Response,
  options: IncusResponseParseOptions,
): Promise<IncusParsedResponse> {
  let raw: unknown
  try {
    raw = await response.json()
  } catch (error: unknown) {
    throw new IncusError('Failed to parse Incus response JSON.', 'VALIDATION_ERROR', {
      ...unconfirmed(options, response.status),
      error: detailsFromUnknown(error),
    })
  }
  const envelope = IncusResponseSchema.safeParse(raw)
  if (!envelope.success) {
    throw new IncusError('Malformed Incus response envelope.', 'VALIDATION_ERROR', {
      ...unconfirmed(options, response.status),
      validation: envelope.error.format(),
    })
  }
  assertHttpAgreement(response, envelope.data, options)
  return {
    envelope: envelope.data,
    etag: response.headers.get('etag') ?? undefined,
  }
}

/**
 * Returns synchronous Incus response metadata or throws a classified provider
 * error. An async envelope is not accepted by a synchronous request boundary.
 */
export function data(
  parsed: IncusParsedResponse,
  options: IncusResponseParseOptions,
): {
  data: unknown
  etag?: string
} {
  const envelope = parsed.envelope
  if (envelope.type === 'error') {
    throw providerError(envelope.error, envelope.error_code, options)
  }
  if (envelope.type === 'async') {
    throw new IncusError('Expected sync response, got async operation', 'API_ERROR', {
      ...unconfirmed(options, 202),
      operationId: envelope.metadata.id,
    })
  }
  return {
    data: envelope.metadata,
    etag: parsed.etag,
  }
}

/**
 * Returns the accepted async operation record or indicates that Incus completed
 * the mutation synchronously.
 *
 * The operation reference and its metadata must identify the same provider
 * operation. Disagreement leaves the mutation outcome uncertain.
 */
export function operation(
  parsed: IncusParsedResponse,
  options: {
    path: string
    method: string
    project?: string
  },
):
  | {
      kind: 'sync'
    }
  | {
      kind: 'async'
      operation: IncusOperation
    } {
  const envelope = parsed.envelope
  if (envelope.type === 'error') {
    throw providerError(envelope.error, envelope.error_code, {
      ...options,
      mutation: true,
    })
  }
  if (envelope.type === 'sync') {
    return {
      kind: 'sync',
    }
  }
  const operationId = envelope.metadata.id
  const expected = `/1.0/operations/${operationId}`
  const scoped = options.project === undefined ? null : `${expected}?project=${encodeURIComponent(options.project)}`
  if (envelope.operation !== expected && envelope.operation !== scoped) {
    throw new IncusError('Incus async operation reference does not match its operation metadata.', 'VALIDATION_ERROR', {
      ...unconfirmed({ ...options, mutation: true }, 202),
      operationId,
    })
  }
  return {
    kind: 'async',
    operation: envelope.metadata,
  }
}

/**
 * Converts a non-successful raw read response into the same provider error
 * vocabulary used by JSON reads.
 *
 * This function is deliberately read-only. Raw mutations must pass through
 * `parseIncusResponse()` with mutation context so malformed, non-Incus, or
 * otherwise ambiguous responses fail closed.
 */
export async function readError(response: Response, path: string, method: string): Promise<IncusError> {
  const options = { path, method }
  let parsed: IncusParsedResponse
  try {
    parsed = await parseIncusResponse(response, options)
  } catch (error: unknown) {
    if (error instanceof IncusError) {
      return error
    }
    return new IncusError('Failed to validate Incus raw read error response.', 'VALIDATION_ERROR', {
      ...unconfirmed(options, response.status),
      error: detailsFromUnknown(error),
    })
  }
  if (parsed.envelope.type === 'error') {
    return providerError(parsed.envelope.error, parsed.envelope.error_code, options)
  }
  return new IncusError('Expected an Incus error envelope for a failed raw read.', 'VALIDATION_ERROR', {
    ...unconfirmed(options, response.status),
    envelopeType: parsed.envelope.type,
  })
}

function providerError(message: string, code: number, options: IncusResponseParseOptions): IncusError {
  const uncertain = options.mutation === true && !REQUEST_REJECTIONS.has(code)
  return new IncusError(message, uncertain ? 'TRANSPORT_ERROR' : providerErrorCode(code), {
    path: options.path,
    method: options.method,
    code,
    terminalProviderStateObserved: !uncertain,
    uncertainProviderOutcome: uncertain,
  })
}
