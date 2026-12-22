import { GlobalError, GlobalErrorCode } from '../errors'

export function toIsoTimestamp(value: Date, field: string): string {
  if (Number.isNaN(value.getTime())) {
    throw new GlobalError(`Durable state contains an invalid '${field}' timestamp.`, GlobalErrorCode.INTERNAL_ERROR)
  }
  return value.toISOString()
}

export function toNullableIsoTimestamp(value: Date | null, field: string): string | null {
  return value === null ? null : toIsoTimestamp(value, field)
}
