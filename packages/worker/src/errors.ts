import { isRecord, type CapsuleFailureCode } from '@qiln/core/server'

/**
 * Custom Error for Incus API, validation, and transport failures.
 *
 * `code` is a server-side technical diagnostic. The optional `reason` names the
 * public catalog outcome that operation classification may persist, or that a
 * rejected submission reports to the client.
 */
export class IncusError extends Error {
  constructor(
    message: string,
    public readonly code:
      'TRANSPORT_ERROR' | 'API_ERROR' | 'VALIDATION_ERROR' | 'NOT_FOUND' | 'CONFLICT' | 'FORBIDDEN' = 'API_ERROR',
    public readonly details?: unknown,
    public readonly reason?: CapsuleFailureCode,
  ) {
    super(message)
    this.name = 'IncusError'
  }
}

function readStringProperty(value: unknown, key: string): string | undefined {
  if (!isRecord(value)) {
    return undefined
  }
  const property = value[key]
  return typeof property === 'string' ? property : undefined
}

function readCause(value: unknown): unknown {
  if (!isRecord(value)) {
    return undefined
  }
  return value.cause
}

/**
 * Safely traverses Drizzle's error wrapping to identify Postgres unique
 * constraint violations.
 *
 * @param err The unknown error object caught in a try/catch.
 * @param constraintName Optional specific constraint name to check against.
 * @returns True if it is a 23505 violation matching the optional constraint.
 */
export function isUniqueConstraintViolation(err: unknown, constraintName?: string): boolean {
  const cause = readCause(err)
  const code = readStringProperty(err, 'code') ?? readStringProperty(cause, 'code')
  const constraint = readStringProperty(err, 'constraint_name') ?? readStringProperty(cause, 'constraint_name')
  if (code !== '23505') {
    return false
  }
  if (constraintName) {
    return constraint === constraintName
  }
  return true
}
