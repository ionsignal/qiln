import { inject, onMounted, onUnmounted, provide, readonly, ref } from 'vue'
import type { InjectionKey, Ref } from 'vue'
import type { TRPCClient } from '@trpc/client'
import type { CapsuleInvalidation, CapsuleStreamMessage } from '@qiln/core/client'
import { useSubmission, type Submission } from './useSubmission'
import type { EngineRouter } from '../trpc'

export type CapsuleClient = Pick<TRPCClient<EngineRouter>, 'capsule' | 'snapshot'>
export type CapsuleCreateRequest = Omit<Parameters<CapsuleClient['capsule']['create']['mutate']>[0], 'idempotencyKey'>
export type CapsuleStreamState = 'connecting' | 'live' | 'interrupted' | 'disconnected'

export interface ProvideCapsulesOptions<TState> {
  client: CapsuleClient
  read: () => Promise<TState>
  apply: (state: TState) => void
  scope?: () => unknown
  isEventRelevant?: (event: CapsuleInvalidation) => boolean
  onError?: (error: Error) => void
}

export interface CapsuleContext {
  refresh: () => Promise<void>
  refreshing: Readonly<Ref<boolean>>
  refreshError: Readonly<Ref<Error | null>>
  stream: Readonly<Ref<CapsuleStreamState>>
  pending: (capsuleId?: string) => Submission | null
  create: (request: CapsuleCreateRequest) => Promise<boolean>
  fork: (capsuleId: string, snapshotId: string, name: string) => Promise<boolean>
  start: (capsuleId: string) => Promise<boolean>
  stop: (capsuleId: string) => Promise<boolean>
  snapshot: (capsuleId: string) => Promise<boolean>
  destroy: (capsuleId: string) => Promise<boolean>
}

const CapsuleContextKey: InjectionKey<CapsuleContext> = Symbol('CapsuleContext')

function toError(error: unknown, fallbackMessage: string): Error {
  return error instanceof Error ? error : new Error(fallbackMessage)
}

/**
 * Stream messages are invalidation hints rather than state. Consumers refetch
 * authoritative state on `resync`, which arrives whenever the stream becomes
 * live, and on relevant invalidations. A Host predicate narrows invalidations
 * for detail pages.
 *
 * There is no polling: a hint lost without an interruption cannot be detected,
 * so an explicit refresh remains available.
 */
export function provideCapsules<TState>(options: ProvideCapsulesOptions<TState>): CapsuleContext {
  const { capsule, snapshot } = options.client
  const refreshing = ref(false)
  const refreshError = ref<Error | null>(null)
  const stream = ref<CapsuleStreamState>('connecting')
  const { pending, submit } = useSubmission(refreshSafely)

  let disposed = false
  let subscription: { unsubscribe: () => void } | null = null
  let refreshPending = false
  let refreshTask: Promise<void> | null = null

  function report(error: unknown, fallbackMessage: string): void {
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

  function isCurrent(scope: unknown): boolean {
    return !disposed && options.scope?.() === scope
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
      connect()
    }
    refreshPending = true
    refreshTask ??= drain()
    return refreshTask
  }

  /**
   * The final pending check and the task release share one synchronous step, so
   * a request can never join a task that has already finished reading. Results
   * and failures from an obsolete navigation scope are discarded.
   */
  async function drain(): Promise<void> {
    refreshing.value = true
    try {
      while (refreshPending && !disposed) {
        refreshPending = false
        const scope = options.scope?.()
        try {
          const state = await options.read()
          if (isCurrent(scope)) {
            options.apply(state)
            refreshError.value = null
          }
        } catch (error: unknown) {
          if (!isCurrent(scope)) {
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
      report(error, 'Failed to refresh capsule state.')
    }
  }

  function isRelevant(event: CapsuleInvalidation): boolean {
    try {
      return options.isEventRelevant?.(event) ?? true
    } catch (error: unknown) {
      report(error, 'Failed to determine capsule event relevance.')
      return false
    }
  }

  function receive(message: CapsuleStreamMessage): void {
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
    }
  }

  function connect(): void {
    subscription?.unsubscribe()
    stream.value = 'connecting'
    subscription = capsule.events.subscribe(undefined, {
      onData: receive,
      onConnectionStateChange: ({ state }) => {
        if (state === 'connecting' && stream.value === 'live') {
          stream.value = 'interrupted'
        }
      },
      onError: error => {
        stream.value = 'disconnected'
        report(error, 'Capsule event stream failed.')
      },
      onComplete: () => {
        stream.value = 'disconnected'
      },
    })
  }

  onMounted(connect)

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
    pending,
    create: request =>
      submit('create', undefined, idempotencyKey => capsule.create.mutate({ ...request, idempotencyKey }), JSON.stringify(request)),
    fork: (capsuleId, snapshotId, name) =>
      submit(
        'fork',
        capsuleId,
        idempotencyKey => capsule.fork.mutate({ snapshotId, name, idempotencyKey }),
        `${snapshotId}:${name}`,
      ),
    start: capsuleId => submit('start', capsuleId, idempotencyKey => capsule.start.mutate({ capsuleId, idempotencyKey })),
    stop: capsuleId => submit('stop', capsuleId, idempotencyKey => capsule.stop.mutate({ capsuleId, idempotencyKey })),
    snapshot: capsuleId =>
      submit('snapshot', capsuleId, idempotencyKey => snapshot.create.mutate({ capsuleId, idempotencyKey })),
    destroy: capsuleId =>
      submit('destroy', capsuleId, idempotencyKey => capsule.destroy.mutate({ capsuleId, idempotencyKey, force: false })),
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
