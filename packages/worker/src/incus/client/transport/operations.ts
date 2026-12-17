import { INCUS_FINAL, IncusOperationSchema, type IncusOperation } from '../schemas/response'
import { IncusError } from '../../../errors'
import { messageFromUnknown } from './error'
import type { OperationAttempt, OperationProbe, OperationSettlement, PendingOperation } from './types'

const DEFAULT_TIMEOUT_MS = 120_000
const DEFAULT_PROBE_INTERVAL_MS = 2_000

const MAX_TIMER_MS = 2_147_483_647

export interface IncusOperationsOptions {
  timeoutMs?: number
  probeIntervalMs?: number
  probe: OperationProbe
}

function assertDuration(value: number, context: string): void {
  if (!Number.isSafeInteger(value) || value <= 0 || value > MAX_TIMER_MS) {
    throw new IncusError(
      `${context} must be a positive integer of at most ${MAX_TIMER_MS} milliseconds.`,
      'VALIDATION_ERROR',
      { value },
    )
  }
}

/**
 * Owns the complete process-local lifecycle of submitted Incus operations.
 *
 * HTTP submission, WebSocket events, HTTP probes, reconnect reconciliation,
 * deadline expiry, and transport shutdown all converge through `settle()`. No
 * other component may resolve, reject, remove, or abort a registered pending
 * operation.
 *
 * Successful settlement carries the terminal operation record itself. Incus
 * discards completed operations shortly after settlement, so results such as an
 * execution exit status are never re-read.
 *
 * This tracker observes only operation IDs returned by prior mutation
 * submissions. It performs no provider discovery, adoption, mutation retry, or
 * durable operation recovery.
 */
export class IncusOperations {
  private readonly timeoutMs: number
  private readonly probeIntervalMs: number
  private readonly probeOperation: OperationProbe
  private readonly pending = new Map<string, PendingOperation>()
  private readonly attempts = new Set<OperationAttempt>()

  private closed = false

  constructor(options: IncusOperationsOptions) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.probeIntervalMs = options.probeIntervalMs ?? DEFAULT_PROBE_INTERVAL_MS
    this.probeOperation = options.probe
    assertDuration(this.timeoutMs, 'Incus operation timeout')
    assertDuration(this.probeIntervalMs, 'Incus operation probe interval')
  }

  /**
   * Starts the one overall deadline before provider mutation submission.
   */
  public begin(path: string, timeoutMs: number = this.timeoutMs): OperationAttempt {
    if (this.closed) {
      throw this.shutdownError()
    }
    assertDuration(timeoutMs, 'Incus operation timeout')
    const attempt: OperationAttempt = {
      path,
      timeoutMs,
      deadlineAt: Date.now() + timeoutMs,
      controller: new AbortController(),
      timer: null,
      operationId: null,
    }
    attempt.timer = setTimeout(() => {
      attempt.controller.abort()
      const operationId = attempt.operationId
      if (operationId) {
        this.settle(operationId, {
          ok: false,
          error: this.deadlineError(attempt, this.pending.get(operationId)?.lastProbeError),
        })
      }
    }, timeoutMs)
    this.attempts.add(attempt)
    return attempt
  }

  /**
   * Returns the shutdown or deadline error that ended an attempt, if any.
   */
  public interruption(attempt: OperationAttempt): IncusError | null {
    if (this.closed) {
      return this.shutdownError(attempt.operationId ?? undefined)
    }
    if (attempt.controller.signal.aborted || Date.now() >= attempt.deadlineAt) {
      return this.deadlineError(attempt)
    }
    return null
  }

  /**
   * Proves an attempt remains within its deadline and the tracker is open.
   */
  public assert(attempt: OperationAttempt): void {
    const interruption = this.interruption(attempt)
    if (interruption) {
      throw interruption
    }
  }

  /**
   * Registers the exact operation ID returned by an asynchronous mutation and
   * resolves with its positively observed successful terminal record.
   *
   * Registration occurs before waiting for WebSocket events or HTTP probes.
   */
  public add(attempt: OperationAttempt, operationId: string, project?: string): Promise<IncusOperation> {
    this.assert(attempt)
    if (this.pending.has(operationId)) {
      throw new IncusError(`Incus operation '${operationId}' is already pending in this transport.`, 'CONFLICT', {
        operationId,
        path: attempt.path,
      })
    }
    attempt.operationId = operationId
    const completion = new Promise<IncusOperation>((resolve, reject) => {
      this.pending.set(operationId, {
        attempt,
        resolve,
        reject,
        probeTimer: null,
        probeInFlight: false,
        settled: false,
        project,
      })
    })

    /**
     * The immediate probe recovers a terminal result whose event arrived before
     * local registration. Later probes continue independently of WebSocket
     * availability.
     */
    this.schedule(operationId, 0)

    return completion
  }

  /**
   * Applies a positively observed Incus operation state.
   *
   * Nonterminal states leave the operation pending. Malformed observations are
   * ignored rather than reinterpreted as provider failure.
   */
  public observe(value: unknown): void {
    const parsed = IncusOperationSchema.safeParse(value)
    if (parsed.success) {
      this.apply(parsed.data)
    }
  }

  /**
   * Probes every operation already registered by this process.
   *
   * Reconciliation never discovers or adopts provider operation IDs.
   */
  public async reconcile(): Promise<void> {
    const operationIds = [...this.pending.keys()]
    if (operationIds.length === 0 || this.closed) {
      return
    }
    console.log(
      `[IncusOperations] Reconciling ${operationIds.length} in-flight operation(s) after event-stream connection.`,
    )
    await Promise.allSettled(operationIds.map(operationId => this.probe(operationId)))
  }

  /**
   * Releases attempt-local timers. Settlement and the public operation call both
   * end their attempt; repeating it is harmless.
   */
  public end(attempt: OperationAttempt): void {
    this.attempts.delete(attempt)
    if (attempt.timer) {
      clearTimeout(attempt.timer)
      attempt.timer = null
    }
  }

  /**
   * Rejects all pending or submitting operations with an uncertain shutdown
   * result.
   */
  public close(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    for (const operationId of [...this.pending.keys()]) {
      this.settle(operationId, {
        ok: false,
        error: this.shutdownError(operationId),
      })
    }
    for (const attempt of this.attempts) {
      attempt.controller.abort()
      this.end(attempt)
    }
  }

  private apply(operation: IncusOperation): void {
    if (!INCUS_FINAL.has(operation.status_code)) {
      return
    }
    this.settle(
      operation.id,
      operation.status_code === 200
        ? {
            ok: true,
            operation,
          }
        : {
            ok: false,
            error: new IncusError(`Incus operation failed: ${operation.err || operation.status}`, 'API_ERROR', {
              operationId: operation.id,
              status: operation.status,
              code: operation.status_code,
              terminalProviderStateObserved: true,
              uncertainProviderOutcome: false,
            }),
          },
    )
  }

  private schedule(operationId: string, delayMs = this.probeIntervalMs): void {
    const pending = this.pending.get(operationId)
    if (!pending || pending.settled || pending.probeTimer || this.closed) {
      return
    }
    pending.probeTimer = setTimeout(() => {
      const current = this.pending.get(operationId)

      if (!current || current !== pending || current.settled || this.closed) {
        return
      }
      current.probeTimer = null
      void this.probe(operationId)
    }, delayMs)
  }

  /**
   * Probes a known operation ID over HTTP.
   *
   * A probe may settle only the operation it requested. Probe failure is
   * retained only as deadline diagnostics. It is not proof of provider success,
   * failure, or absence.
   */
  private async probe(operationId: string): Promise<void> {
    const pending = this.pending.get(operationId)
    if (!pending || pending.settled || pending.probeInFlight || this.closed) {
      return
    }
    pending.probeInFlight = true
    try {
      const operation = IncusOperationSchema.parse(
        await this.probeOperation(operationId, pending.project, pending.attempt.controller.signal),
      )
      if (operation.id !== operationId) {
        throw new Error(`Incus returned operation '${operation.id}' for a probe of '${operationId}'.`)
      }
      this.apply(operation)
    } catch (error: unknown) {
      const current = this.pending.get(operationId)
      if (current === pending && !current.settled) {
        current.lastProbeError = messageFromUnknown(error)
      }
    } finally {
      const current = this.pending.get(operationId)
      if (current === pending && !current.settled) {
        current.probeInFlight = false
        this.schedule(operationId)
      }
    }
  }

  /**
   * Provides the only terminal settlement path for registered operations.
   */
  private settle(operationId: string, settlement: OperationSettlement): void {
    const pending = this.pending.get(operationId)
    if (!pending || pending.settled) {
      return
    }
    pending.settled = true
    this.pending.delete(operationId)
    this.end(pending.attempt)
    if (pending.probeTimer) {
      clearTimeout(pending.probeTimer)
      pending.probeTimer = null
    }
    pending.attempt.controller.abort()
    if (settlement.ok) {
      pending.resolve(settlement.operation)
    } else {
      pending.reject(settlement.error)
    }
  }

  private deadlineError(attempt: OperationAttempt, lastProbeError?: string): IncusError {
    const { operationId } = attempt
    return new IncusError(
      operationId
        ? `Incus operation '${operationId}' exceeded its overall deadline; the provider outcome is unknown.`
        : 'Incus provider mutation exceeded its overall deadline; the provider outcome is unknown.',
      'TRANSPORT_ERROR',
      {
        path: attempt.path,
        operationId,
        timeoutMs: attempt.timeoutMs,
        uncertainProviderOutcome: true,
        terminalProviderStateObserved: false,
        ...(lastProbeError === undefined ? {} : { lastProbeError }),
      },
    )
  }

  private shutdownError(operationId?: string): IncusError {
    return new IncusError(
      'Incus client is shutting down; the provider operation outcome may be unknown.',
      'TRANSPORT_ERROR',
      {
        operationId: operationId ?? null,
        uncertainProviderOutcome: true,
        terminalProviderStateObserved: false,
        transportShutdown: true,
      },
    )
  }
}
