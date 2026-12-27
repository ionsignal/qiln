import { computed, inject, onMounted, onUnmounted, provide, readonly, ref, watch } from 'vue'
import type { InjectionKey, Ref } from 'vue'
import type { TRPCClient } from '@trpc/client'
import type {
  CapsuleInvalidation,
  CapsuleOperationDetail,
  CapsuleOperationReceipt,
  CapsuleStreamMessage,
} from '@qiln/core/client'
import { useSubmission, type Submission } from './useSubmission'
import type { EngineRouter } from '../trpc'

export type CapsuleClient = Pick<TRPCClient<EngineRouter>, 'capsule' | 'operation' | 'snapshot'>
export type CapsuleCreateRequest = Omit<Parameters<CapsuleClient['capsule']['create']['mutate']>[0], 'idempotencyKey'>
export type CapsuleStreamState = 'connecting' | 'live' | 'interrupted' | 'disconnected'

type StepListener = (operationId: string) => void
type SubmissionResult = Promise<CapsuleOperationReceipt | false>

export interface ProvideCapsulesOptions<TState> {
  client: CapsuleClient
  read: (signal: AbortSignal) => Promise<TState>
  apply: (state: TState) => void
  navigationSignal: () => AbortSignal
  isEventRelevant?: (event: CapsuleInvalidation) => boolean
  onError?: (error: Error) => void
}

export interface CapsuleContext {
  refresh: () => Promise<void>
  refreshing: Readonly<Ref<boolean>>
  refreshError: Readonly<Ref<Error | null>>
  stream: Readonly<Ref<CapsuleStreamState>>
  stale: Readonly<Ref<boolean>>
  pending: (capsuleId?: string) => Submission | null
  create: (request: CapsuleCreateRequest) => SubmissionResult
  fork: (capsuleId: string, snapshotId: string, name: string) => SubmissionResult
  start: (capsuleId: string) => SubmissionResult
  stop: (capsuleId: string) => SubmissionResult
  snapshot: (capsuleId: string) => SubmissionResult
  destroy: (capsuleId: string) => SubmissionResult
  navigationSignal: () => AbortSignal
  readOperation: (operationId: string, signal: AbortSignal) => Promise<CapsuleOperationDetail>
  onStepChange: (listener: StepListener) => () => void
}

const CapsuleContextKey: InjectionKey<CapsuleContext> = Symbol('CapsuleContext')

function toError(error: unknown, fallbackMessage: string): Error {
  return error instanceof Error ? error : new Error(fallbackMessage)
}

/**
 * Stream messages are invalidation hints rather than state. Consumers refetch
 * authoritative state on `resync`, which arrives whenever the stream becomes
 * live, and on relevant invalidations. A Host predicate narrows invalidations
 * for detail pages. Step invalidations reach only the views of that operation.
 *
 * The Host supplies the current navigation's signal, which bounds reads only.
 * Submissions are never cancelled.
 *
 * There is no polling: a hint lost without an interruption cannot be detected,
 * so an explicit refresh remains available.
 */
export function provideCapsules<TState>(options: ProvideCapsulesOptions<TState>): CapsuleContext {
  const { capsule, operation, snapshot } = options.client
  const refreshing = ref(false)
  const refreshError = ref<Error | null>(null)
  const stream = ref<CapsuleStreamState>('connecting')
  const stale = computed(() => stream.value === 'interrupted' || stream.value === 'disconnected')
  const stepListeners = new Set<StepListener>()
  const { pending, submit } = useSubmission(refreshSafely)

  let disposed = false
  let subscription: { unsubscribe: () => void } | null = null
  let refreshPending = false
  let refreshTask: Promise<void> | null = null

  function reportError(error: unknown, fallbackMessage: string): void {
    const normalizedError = toError(error, fallbackMessage)
    if (!options.onError) {
      console.error('[provideCapsules] Background capsule synchronization failed.', normalizedError)
      return
    }
    try {
      options.onError(normalizedError)
    } catch (handlerError: unknown) {
      console.error('[provideCapsules] Capsule error handler failed.', handlerError)
    }
  }

  function isCurrentScope(signal: AbortSignal): boolean {
    return !disposed && !signal.aborted && options.navigationSignal() === signal
  }

  /**
   * Serializes refreshes from mutations, stream messages, and explicit Host
   * requests. A request arriving during a read causes one further pass, so an
   * older read cannot race a newer one and changes committed meanwhile are
   * observed. A request also reopens a disconnected stream.
   */
  function refresh(): Promise<void> {
    if (disposed) {
      return Promise.resolve()
    }
    if (stream.value === 'disconnected') {
      openStream()
    }
    refreshPending = true
    refreshTask ??= drainRefreshes()
    return refreshTask
  }

  /**
   * The final pending check and the task release share one synchronous step, so
   * a request can never join a task that has already finished reading. Results
   * and failures from an obsolete navigation scope are discarded.
   */
  async function drainRefreshes(): Promise<void> {
    refreshing.value = true
    try {
      while (refreshPending && !disposed) {
        refreshPending = false
        const signal = options.navigationSignal()
        if (signal.aborted) {
          continue
        }
        try {
          const state = await options.read(signal)
          if (isCurrentScope(signal)) {
            options.apply(state)
            refreshError.value = null
          }
        } catch (error: unknown) {
          if (!isCurrentScope(signal)) {
            continue
          }
          const failure = toError(error, 'Failed to refresh capsule state.')
          refreshError.value = failure
          if (!refreshPending) {
            throw failure
          }
        }
      }
    } finally {
      refreshing.value = false
      refreshTask = null
    }
  }

  async function refreshSafely(): Promise<void> {
    try {
      await refresh()
    } catch (error: unknown) {
      reportError(error, 'Failed to refresh capsule state.')
    }
  }

  function isRelevant(event: CapsuleInvalidation): boolean {
    try {
      return options.isEventRelevant?.(event) ?? true
    } catch (error: unknown) {
      reportError(error, 'Failed to determine capsule event relevance.')
      return false
    }
  }

  function handleStreamMessage(message: CapsuleStreamMessage): void {
    switch (message.type) {
      case 'resync':
        stream.value = 'live'
        void refreshSafely()
        return
      case 'interrupted':
        stream.value = 'interrupted'
        return
      case 'invalidate':
        if (isRelevant(message)) {
          void refreshSafely()
        }
        return
      case 'invalidate_step':
        stepListeners.forEach(listener => listener(message.operationId))
    }
  }

  function onStepChange(listener: StepListener): () => void {
    stepListeners.add(listener)
    return () => {
      stepListeners.delete(listener)
    }
  }

  function openStream(): void {
    subscription?.unsubscribe()
    stream.value = 'connecting'
    subscription = capsule.events.subscribe(undefined, {
      onData: handleStreamMessage,
      onConnectionStateChange: ({ state }) => {
        if (state === 'connecting' && stream.value === 'live') {
          stream.value = 'interrupted'
        }
      },
      onError: error => {
        stream.value = 'disconnected'
        reportError(error, 'Capsule event stream failed.')
      },
      onComplete: () => {
        stream.value = 'disconnected'
      },
    })
  }

  watch(options.navigationSignal, () => {
    refreshError.value = null
  })

  onMounted(openStream)

  onUnmounted(() => {
    disposed = true
    refreshPending = false
    subscription?.unsubscribe()
    subscription = null
  })

  const context: CapsuleContext = {
    refresh,
    refreshing: readonly(refreshing),
    refreshError: readonly(refreshError),
    stream: readonly(stream),
    stale,
    pending,
    create: request => submit('create', undefined, idempotencyKey => capsule.create.mutate({ ...request, idempotencyKey }), JSON.stringify(request)),
    fork: (capsuleId, snapshotId, name) =>
      submit(
        'fork',
        capsuleId,
        idempotencyKey => capsule.fork.mutate({ snapshotId, name, idempotencyKey }),
        `${snapshotId}:${name}`,
      ),
    start: capsuleId => submit('start', capsuleId, idempotencyKey => capsule.start.mutate({ capsuleId, idempotencyKey })),
    stop: capsuleId => submit('stop', capsuleId, idempotencyKey => capsule.stop.mutate({ capsuleId, idempotencyKey })),
    snapshot: capsuleId => submit('snapshot', capsuleId, idempotencyKey => snapshot.create.mutate({ capsuleId, idempotencyKey })),
    destroy: capsuleId => submit('destroy', capsuleId, idempotencyKey => capsule.destroy.mutate({ capsuleId, idempotencyKey, force: false })),
    navigationSignal: options.navigationSignal,
    readOperation: (operationId, signal) => operation.detail.query({ operationId }, { signal }),
    onStepChange,
  }

  provide(CapsuleContextKey, context)

  return context
}

export function useCapsuleContext(): CapsuleContext {
  const context = inject(CapsuleContextKey)
  if (!context) {
    throw new Error('[qiln-engine] useCapsuleContext must be used inside a component tree that calls provideCapsules()')
  }
  return context
}
