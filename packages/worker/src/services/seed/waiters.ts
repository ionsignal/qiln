import { IncusError } from '../../errors'
import type { SeedBuildStatus } from '@qiln/core/server'

/**
 * A waiter subscribes before reading PostgreSQL, closing the publication race.
 * Notifications carry no result and never authorize a clone.
 *
 * The maximum recipe duration is one day. The remaining budget covers
 * provisioning, shutdown and publication. Expiry fails the waiting create;
 * it never retires the builder or reserves a replacement.
 */
const MAX_WAIT_MS = 26 * 60 * 60_000

export class SeedWaiters {
  private readonly listeners = new Map<string, Set<() => void>>()
  private stopped = false

  public async wait(builderOperationId: string, status: () => Promise<SeedBuildStatus>): Promise<void> {
    if (this.stopped) {
      throw new IncusError('Seed waiting is closed.', 'CONFLICT')
    }
    let wake!: () => void
    const notification = new Promise<void>(resolve => {
      wake = resolve
    })
    const listeners = this.listeners.get(builderOperationId) ?? new Set<() => void>()
    listeners.add(wake)
    this.listeners.set(builderOperationId, listeners)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const current = await status()
      if (current !== 'building' && current !== 'publishing') {
        return
      }
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new IncusError('The bound seed build did not publish within the waiting deadline.', 'CONFLICT'))
        }, MAX_WAIT_MS)
      })
      await Promise.race([notification, deadline])
      if (this.stopped) {
        throw new IncusError('Seed waiting stopped before publication could be confirmed.', 'CONFLICT')
      }
    } finally {
      clearTimeout(timer)
      listeners.delete(wake)
      if (listeners.size === 0 && this.listeners.get(builderOperationId) === listeners) {
        this.listeners.delete(builderOperationId)
      }
    }
  }

  public notify(builderOperationId: string): void {
    const listeners = this.listeners.get(builderOperationId)
    if (!listeners) {
      return
    }
    this.listeners.delete(builderOperationId)
    for (const wake of listeners) {
      wake()
    }
  }

  /**
   * Wakes outstanding waiters without manufacturing a successful publication.
   */
  public stop(): void {
    this.stopped = true
    for (const operationId of this.listeners.keys()) {
      this.notify(operationId)
    }
  }
}
