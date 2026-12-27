import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { CapsuleOperationDetail, CapsuleOperationSummary, CapsuleSummary } from '@qiln/core/client'
import { useCapsuleContext } from './useCapsuleContext'

/**
 * The operation a capsule view should show: the current one, then its result
 * until the view closes. An inactive capsule always shows its last result.
 */
export function useTracedOperation(summary: () => CapsuleSummary) {
  const tracedId = ref<string>()
  watch(
    () => summary().operation?.id,
    id => {
      tracedId.value = id ?? tracedId.value
    },
    { immediate: true },
  )
  return computed<CapsuleOperationSummary | null>(() => {
    const { capsule, operation, outcome } = summary()
    if (operation !== null) {
      return operation
    }
    const retained = capsule.lifecycleStatus !== 'active' || outcome?.id === tracedId.value
    return retained ? outcome : null
  })
}

/**
 * Live detail of one operation, without polling. A step hint re-reads it, as
 * does every authoritative page read, which replaces the summary object.
 * Consumers key their component by operation ID.
 */
export function useOperationDetail(summary: () => CapsuleOperationSummary) {
  const { readOperation, onStepChange, navigationSignal } = useCapsuleContext()
  const { id } = summary()
  const disposal = new AbortController()
  const detail = shallowRef<CapsuleOperationDetail | null>(null)
  const clockOffset = ref(0)
  const readFailed = ref(false)
  let reading = false
  let readAgain = false
  async function read(): Promise<void> {
    readAgain = true
    if (reading) {
      return
    }
    reading = true
    while (readAgain && !disposal.signal.aborted) {
      readAgain = false
      const signal = AbortSignal.any([disposal.signal, navigationSignal()])
      try {
        const next = await readOperation(id, signal)
        if (!signal.aborted) {
          clockOffset.value = Date.now() - Date.parse(next.observedAt)
          detail.value = next
          readFailed.value = false
        }
      } catch (error: unknown) {
        if (!signal.aborted) {
          readFailed.value = true
          console.error('[useOperationDetail] Operation read failed.', error)
        }
      }
    }
    reading = false
  }
  onMounted(read)
  watch(summary, () => void read())
  onUnmounted(() => disposal.abort())
  onUnmounted(
    onStepChange(operationId => {
      if (operationId === id) {
        void read()
      }
    }),
  )
  return { detail, clockOffset, readFailed }
}
