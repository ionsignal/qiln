import type { PreviewService } from './routing/preview'
import type { CapsuleRuntimeReconciler } from './runtime'

export interface CapsuleRuntimeReconciliationDependencies {
  runtime: CapsuleRuntimeReconciler
  preview: PreviewService
  intervalMs: number
}

/**
 * Owns ordered startup and periodic reconciliation for mutable runtime state.
 *
 * Each pass observes and persists capsule runtime state before preview routing
 * reads capsule eligibility. This coordinator is the sole timer owner for the
 * runtime-to-preview reconciliation sequence. Preview serialization belongs to
 * the preview service.
 */
export class CapsuleRuntimeReconciliationCoordinator {
  private timer: ReturnType<typeof setInterval> | null = null
  private running: Promise<void> | null = null

  constructor(private readonly dependencies: CapsuleRuntimeReconciliationDependencies) {}

  public async reconcile(): Promise<void> {
    await this.dependencies.runtime.reconcile()
    await this.dependencies.preview.reconcile()
  }

  public start(): void {
    if (this.timer) {
      return
    }
    this.timer = setInterval(() => this.tick(), this.dependencies.intervalMs)
    this.timer.unref()
  }

  /**
   * Stops periodic scheduling and waits for an in-flight pass. Preview disposal
   * belongs to the runtime, after accepted operations no longer need previews.
   */
  public async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    await this.running
  }

  private tick(): void {
    if (this.running) {
      return
    }
    this.running = this.reconcile()
      .catch((error: unknown) => {
        console.warn('[CapsuleRuntimeReconciliationCoordinator] Periodic runtime reconciliation failed.', error)
      })
      .finally(() => {
        this.running = null
      })
  }
}
