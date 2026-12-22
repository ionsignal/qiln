import { reactive } from 'vue'
import { useMessage } from 'naive-ui'
import { isTRPCClientError } from '@trpc/client'
import {
  CapsuleOperationIdempotencyKeySchema,
  type CapsuleOperationIdempotencyKey,
  type CapsuleOperationReceipt,
} from '@qiln/core/client'
import { receiptNotice } from '../presentation'

export type Submission = 'create' | 'fork' | 'snapshot' | 'start' | 'stop' | 'destroy'

const CREATION = ''

function createIdempotencyKey(): CapsuleOperationIdempotencyKey | null {
  if (import.meta.env.SSR || typeof globalThis.crypto?.randomUUID !== 'function') {
    return null
  }
  const result = CapsuleOperationIdempotencyKeySchema.safeParse(globalThis.crypto.randomUUID())
  return result.success ? result.data : null
}

/**
 * Page-scoped capsule submissions.
 *
 * One submission may be pending per capsule, so unrelated capsules never block
 * each other. Every intent keeps its idempotency key until a receipt confirms
 * it, independently of refreshed operation IDs, so retrying an unconfirmed
 * submission can never become a second operation. Receipts prove acceptance or
 * replay, not completion.
 *
 * `settle` reads authoritative state after every outcome. A failed read never
 * turns an accepted submission into a reported failure.
 */
export function useSubmission(settle: () => Promise<void>) {
  const message = useMessage()
  const pending = reactive(new Map<string, Submission>())
  const keys = new Map<string, CapsuleOperationIdempotencyKey>()

  /**
   * Resolves to the receipt, or to `false` so that an open confirmation popover
   * stays open when nothing was confirmed.
   */
  async function submit(
    kind: Submission,
    capsuleId: string | undefined,
    send: (idempotencyKey: CapsuleOperationIdempotencyKey) => Promise<CapsuleOperationReceipt>,
    intentDetail = '',
  ): Promise<CapsuleOperationReceipt | false> {
    const target = capsuleId ?? CREATION
    if (pending.has(target)) {
      return false
    }
    const intent = `${kind}:${target}:${intentDetail}`
    const idempotencyKey = keys.get(intent) ?? createIdempotencyKey()
    if (idempotencyKey === null) {
      message.error('Unable to generate an operation key. Use a modern browser in a secure context.')
      return false
    }
    keys.set(intent, idempotencyKey)
    pending.set(target, kind)
    try {
      const receipt = await send(idempotencyKey)
      keys.delete(intent)
      const notice = receiptNotice(receipt)
      message[notice.type](notice.text)
      return receipt
    } catch (error: unknown) {
      message.error(
        isTRPCClientError(error)
          ? error.message
          : 'The submission could not be confirmed. Refresh state before retrying.',
      )
      return false
    } finally {
      await settle()
      pending.delete(target)
    }
  }

  return {
    pending: (capsuleId?: string): Submission | null => pending.get(capsuleId ?? CREATION) ?? null,
    submit,
  }
}
