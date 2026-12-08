import { inject, onMounted, onUnmounted, provide, readonly, ref } from 'vue'
import {
  CapsuleEventSchema,
  type CapsuleBlueprintDigest,
  type CapsuleCreateReceipt,
  type CapsuleDestroyOptionsInput,
  type CapsuleDestroyReceipt,
  type CapsuleEvent,
  type CapsuleOperationIdempotencyKey,
  type CapsuleSnapshotCreateReceipt,
  type CapsuleStartReceipt,
  type CapsuleStopReceipt,
} from '@qiln/core/client'
import type { InjectionKey, Ref } from 'vue'
import type { TRPCClient } from '@trpc/client'
import type { EngineRouter } from '../trpc'

export type CapsuleClient = Pick<TRPCClient<EngineRouter>, 'capsule' | 'snapshot'>

export interface CapsuleEventStreamSubscription {
  unsubscribe: () => void
}

export interface CapsuleCreateClientInput {
  name: string
  blueprintName: string
  blueprintDigest: CapsuleBlueprintDigest
  idempotencyKey: CapsuleOperationIdempotencyKey
  cpu?: string
  memory?: string
}

export interface CapsuleForkClientInput {
  snapshotId: string
  name: string
  idempotencyKey: CapsuleOperationIdempotencyKey
}

/**
 * Shared input for capsule mutations.
 *
 * Callers own idempotency-key generation so a retry of the same user intent can
 * reuse the same key rather than accidentally submitting a second operation.
 */
export interface CapsuleMutationInput {
  capsuleId: string
  idempotencyKey: CapsuleOperationIdempotencyKey
}

/**
 * Destroy states its force intent explicitly. A force destroy also carries its
 * reason and acknowledgement, so an incomplete force request cannot compile.
 */
export type CapsuleDestroyInput = CapsuleMutationInput & CapsuleDestroyOptionsInput

export interface ProvideCapsulesOptions {
  client: CapsuleClient
  subscribe: (handler: (rawEvent: unknown) => void) => CapsuleEventStreamSubscription

  /**
   * Fetches and installs authoritative state for the currently selected scope.
   *
   * Hosts own navigation and must discard responses for obsolete route scopes.
   * This callback must not call the returned context's refresh method.
   */
  refresh: () => Promise<void>

  /**
   * Omit for an owner-wide index. Detail callers should read their current
   * capsule identity inside this predicate rather than capture an initial ID.
   */
  isEventRelevant?: (event: CapsuleEvent) => boolean
  onError?: (error: Error) => void
}

export interface CapsuleContext {
  refresh: () => Promise<void>
  refreshing: Readonly<Ref<boolean>>
  refreshError: Readonly<Ref<Error | null>>

  capsule: {
    create: (input: CapsuleCreateClientInput) => Promise<CapsuleCreateReceipt>
    fork: (input: CapsuleForkClientInput) => Promise<CapsuleCreateReceipt>
    start: (input: CapsuleMutationInput) => Promise<CapsuleStartReceipt>
    stop: (input: CapsuleMutationInput) => Promise<CapsuleStopReceipt>
    destroy: (input: CapsuleDestroyInput) => Promise<CapsuleDestroyReceipt>
  }
  snapshot: {
    create: (input: CapsuleMutationInput) => Promise<CapsuleSnapshotCreateReceipt>
  }
}

const CapsuleContextKey: InjectionKey<CapsuleContext> = Symbol('CapsuleContext')

function toError(error: unknown, fallbackMessage: string): Error {
  return error instanceof Error ? error : new Error(fallbackMessage)
}

/**
 * Capsule events are invalidation hints rather than an authoritative state
 * stream. Consumers refetch authoritative state after receiving one.
 *
 * Every validated capsule event can invalidate the owner-wide index, including
 * preview and route changes. A Host predicate narrows detail-page refreshes.
 */
export function provideCapsules(options: ProvideCapsulesOptions): CapsuleContext {
  const refreshing = ref(false)
  const refreshError = ref<Error | null>(null)

  let disposed = false
  let eventSubscription: CapsuleEventStreamSubscription | null = null
  let eventStreamActive = false
  let eventRefreshScheduled = false
  let refreshPending = false
  let refreshTask: Promise<void> | null = null

  function reportBackgroundError(error: unknown, fallbackMessage: string): void {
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

  /**
   * Serializes refreshes from mutations, events, and explicit Host requests.
   *
   * Requests arriving during a read cause one further pass. This prevents an
   * older read from racing a mutation refresh and observes changes committed
   * while the current query was running.
   */
  function refresh(): Promise<void> {
    if (disposed) {
      return Promise.resolve()
    }
    refreshPending = true
    if (refreshTask !== null) {
      return refreshTask
    }
    refreshing.value = true
    refreshTask = Promise.resolve()
      .then(async () => {
        let lastError: Error | null = null
        while (!disposed && refreshPending) {
          refreshPending = false
          try {
            await options.refresh()
            lastError = null
            if (!disposed) {
              refreshError.value = null
            }
          } catch (error: unknown) {
            lastError = toError(error, 'Failed to refresh capsule state.')
            if (!disposed) {
              refreshError.value = lastError
            }
          }
        }
        if (!disposed && lastError !== null) {
          throw lastError
        }
      })
      .finally(() => {
        refreshing.value = false
        refreshTask = null
      })
    return refreshTask
  }

  async function refreshSafely(): Promise<void> {
    try {
      await refresh()
    } catch (error: unknown) {
      reportBackgroundError(error, 'Failed to refresh capsule state.')
    }
  }

  /**
   * Coalesces synchronous event bursts before requesting a refresh.
   *
   * If another event arrives while a refresh is running, refresh() requests an
   * additional pass rather than starting an overlapping query.
   */
  function scheduleEventRefresh(): void {
    if (!eventStreamActive || eventRefreshScheduled) {
      return
    }
    eventRefreshScheduled = true
    queueMicrotask(() => {
      eventRefreshScheduled = false
      if (eventStreamActive && !disposed) {
        void refreshSafely()
      }
    })
  }

  function handleCapsuleEvent(rawEvent: unknown): void {
    const parsedEvent = CapsuleEventSchema.safeParse(rawEvent)
    if (!parsedEvent.success) {
      return
    }
    try {
      if (options.isEventRelevant && !options.isEventRelevant(parsedEvent.data)) {
        return
      }
    } catch (error: unknown) {
      reportBackgroundError(error, 'Failed to determine capsule event relevance.')
      return
    }
    scheduleEventRefresh()
  }

  /**
   * A durable mutation receipt must not be converted into a client-visible
   * mutation failure merely because the follow-up refresh failed.
   */
  async function submitAndRefresh<TResult>(submit: () => Promise<TResult>): Promise<TResult> {
    const result = await submit()
    await refreshSafely()
    return result
  }

  onMounted(() => {
    eventStreamActive = true
    try {
      eventSubscription = options.subscribe(handleCapsuleEvent)
    } catch (error: unknown) {
      eventStreamActive = false
      reportBackgroundError(error, 'Failed to subscribe to capsule events.')
    }
  })

  onUnmounted(() => {
    disposed = true
    eventStreamActive = false
    refreshPending = false
    eventRefreshScheduled = false
    eventSubscription?.unsubscribe()
    eventSubscription = null
  })

  const { capsule, snapshot } = options.client
  const context: CapsuleContext = {
    refresh,
    refreshing: readonly(refreshing),
    refreshError: readonly(refreshError),
    capsule: {
      create: input => submitAndRefresh(() => capsule.create.mutate(input)),
      fork: input => submitAndRefresh(() => capsule.fork.mutate(input)),
      start: input => submitAndRefresh(() => capsule.start.mutate(input)),
      stop: input => submitAndRefresh(() => capsule.stop.mutate(input)),
      destroy: input => submitAndRefresh(() => capsule.destroy.mutate(input)),
    },
    snapshot: {
      create: input => submitAndRefresh(() => snapshot.create.mutate(input)),
    },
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
