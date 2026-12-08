import { CapsuleOperationIdempotencyKeySchema, type CapsuleOperationIdempotencyKey } from '@qiln/core/client'

function createKey(): CapsuleOperationIdempotencyKey | null {
  if (import.meta.env.SSR || typeof globalThis.crypto?.randomUUID !== 'function') {
    return null
  }
  const result = CapsuleOperationIdempotencyKeySchema.safeParse(globalThis.crypto.randomUUID())
  return result.success ? result.data : null
}

/**
 * Pairs one pending user intent with its idempotency key. A retry of the same
 * intent reuses the key, so an unconfirmed submission cannot become a second
 * operation. Callers clear the intent once a receipt confirms acceptance.
 */
export function useOperationIntent() {
  let pending: { fingerprint: string; key: CapsuleOperationIdempotencyKey } | null = null
  return {
    keyFor(fingerprint: string): CapsuleOperationIdempotencyKey | null {
      if (pending?.fingerprint !== fingerprint) {
        const key = createKey()
        pending = key === null ? null : { fingerprint, key }
      }
      return pending?.key ?? null
    },
    clear(): void {
      pending = null
    },
  }
}
