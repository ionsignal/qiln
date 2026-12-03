import type { PreviewRouteController } from './controller'
import type { PreviewStore } from './store'

export interface PreviewServiceDependencies {
  store: PreviewStore
  controller: PreviewRouteController
}

/**
 * Public capability for editable branch previews.
 *
 * Durable transitions belong to the store and Caddy orchestration to the route
 * controller. This service serializes reconciliation, withdrawal, and resume
 * within one Worker process so overlapping requests cannot interleave their
 * Caddy mutations.
 *
 * Timer ownership belongs to the capsule runtime reconciliation coordinator, so
 * every periodic preview pass is preceded by branch runtime reconciliation.
 */
export class PreviewService {
  private queue: Promise<void> = Promise.resolve()
  private stopped = false

  constructor(private readonly dependencies: PreviewServiceDependencies) {}

  public reconcile(): Promise<void> {
    return this.exclusive(async () => {
      const { store, controller } = this.dependencies
      const [branches, previews] = await Promise.all([store.branches(), store.previews()])
      const previewsByBranch = Map.groupBy(previews, preview => preview.branchId)
      for (const branch of branches) {
        await controller.reconcile(branch, previewsByBranch.get(branch.id) ?? [])
      }
    })
  }

  public withdrawBranch(ownerId: string, capsuleId: string, branchId: string): Promise<void> {
    return this.exclusive(async () => {
      const { store, controller } = this.dependencies
      for (const preview of await store.withdraw(ownerId, capsuleId, branchId)) {
        await controller.withdraw(preview)
      }
    })
  }

  public resumeBranch(ownerId: string, capsuleId: string, branchId: string): Promise<void> {
    return this.exclusive(() => this.dependencies.store.resume(ownerId, capsuleId, branchId))
  }

  /**
   * Skips every request queued afterwards and waits for the one in flight.
   */
  public async stop(): Promise<void> {
    this.stopped = true
    await this.queue
  }

  private exclusive(action: () => Promise<void>): Promise<void> {
    const execution = this.queue.then(() => (this.stopped ? undefined : action()))
    this.queue = execution.catch(() => undefined)
    return execution
  }
}
