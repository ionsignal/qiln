import { inject, onMounted, onUnmounted, provide, readonly, ref } from 'vue'
import {
  CapsuleEventSchema,
  type CapsuleBlueprintDigest,
  type CapsuleCreateReceipt,
  type CapsuleDestroyOptionsInput,
  type CapsuleDestroyReceipt,
  type CapsuleEvent,
  type CapsuleOperationIdempotencyKey,
  type CapsuleStartReceipt,
  type CapsuleStopReceipt,
} from '@qiln/core/client'
import type { InjectionKey, Ref } from 'vue'
import type { TRPCClient } from '@trpc/client'
import type { EngineRouter } from '../trpc'
import type { CapsuleOperationSummary, CapsuleSnapshotSummary } from '../types'

export type CapsuleClient = TRPCClient<EngineRouter>['capsules']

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
  onEventStream: (handler: (rawEvent: unknown) => void) => CapsuleEventStreamSubscription
  onError?: (error: Error) => void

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
}

export interface CapsuleContext {
  refresh: () => Promise<void>
  refreshing: Readonly<Ref<boolean>>
  refreshError: Readonly<Ref<Error | null>>

  createCapsule: (input: CapsuleCreateClientInput) => Promise<CapsuleCreateReceipt>
  destroy: (input: CapsuleDestroyInput) => Promise<CapsuleDestroyReceipt>
  start: (input: CapsuleMutationInput) => Promise<CapsuleStartReceipt>
  stop: (input: CapsuleMutationInput) => Promise<CapsuleStopReceipt>

  getOperation: (operationId: string) => Promise<CapsuleOperationSummary>
  listOperations: (capsuleId: string) => Promise<CapsuleOperationSummary[]>
  listSnapshots: (capsuleId: string) => Promise<CapsuleSnapshotSummary[]>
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
      eventSubscription = options.onEventStream(handleCapsuleEvent)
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

  const context: CapsuleContext = {
    refresh,
    refreshing: readonly(refreshing),
    refreshError: readonly(refreshError),
    createCapsule: input => submitAndRefresh(() => options.client.create.mutate(input)),
    destroy: input => submitAndRefresh(() => options.client.destroy.mutate(input)),
    start: input => submitAndRefresh(() => options.client.start.mutate(input)),
    stop: input => submitAndRefresh(() => options.client.stop.mutate(input)),
    getOperation: operationId => options.client.operations.get.query({ operationId }),
    listOperations: capsuleId => options.client.operations.list.query({ capsuleId }),
    // Client-safe committed summaries only; no capture mutation or provider evidence.
    listSnapshots: capsuleId => options.client.snapshots.list.query({ capsuleId }),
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
