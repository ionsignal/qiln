const LOGGER_PREFIX = '[OperationSupervisor]'

/**
 * Tracks capsule operation executors started by one Worker process.
 *
 * This supervisor is deliberately process-local. It is not a durable queue,
 * scheduler, lease manager, retry mechanism, recovery engine, or source of
 * operation truth. PostgreSQL remains authoritative for operation state, and
 * the owning runtime bounds how long shutdown waits.
 */
export class OperationSupervisor {
  private readonly executions = new Map<string, Promise<void>>()
  private closed = false

  /**
   * A false result means the operation is already tracked or scheduling has
   * closed. The caller must preserve the durable accepted operation for
   * startup abandonment and must never run the executor untracked.
   */
  public schedule(operationId: string, execute: () => Promise<void>): boolean {
    if (this.closed || this.executions.has(operationId)) {
      return false
    }
    // Deferring the call routes synchronous executor failures through the
    // same rejection boundary.
    const execution = Promise.resolve()
      .then(execute)
      .catch((error: unknown) => {
        console.error(`${LOGGER_PREFIX} Capsule operation executor '${operationId}' rejected.`, error)
      })
      .finally(() => {
        this.executions.delete(operationId)
      })
    this.executions.set(operationId, execution)
    return true
  }

  /**
   * Rejects future scheduling. Running executors cannot be cancelled and
   * remain tracked until they settle.
   */
  public close(): void {
    this.closed = true
  }

  public activeOperationIds(): string[] {
    return [...this.executions.keys()]
  }

  /**
   * Resolves once every tracked executor settles. Callers close scheduling
   * first so the tracked set cannot grow while waiting.
   */
  public async settled(): Promise<void> {
    await Promise.all(this.executions.values())
  }
}
