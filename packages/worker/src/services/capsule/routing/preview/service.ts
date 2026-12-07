import type { PreviewRouteController } from './controller'
import type { PreviewRepository } from './store'

export interface PreviewServiceDependencies {
  store: PreviewRepository
  controller: PreviewRouteController
}

/**
 * Public capability for capsule previews.
 *
 * Durable transitions belong to the repository and Caddy orchestration to the
 * route controller. This service serializes reconciliation, withdrawal, and
 * resume within one Worker process so overlapping requests cannot interleave
 * their Caddy mutations.
 *
 * Timer ownership belongs to the capsule runtime reconciliation coordinator, so
 * every periodic preview pass is preceded by runtime reconciliation.
 */
export class PreviewService {
  private queue: Promise<void> = Promise.resolve()
  private stopped = false

  constructor(private readonly dependencies: PreviewServiceDependencies) {}

  public reconcile(): Promise<void> {
    return this.exclusive(async () => {
      const { store, controller } = this.dependencies
      const [capsules, previews] = await Promise.all([store.capsules(), store.previews()])
      const previewsByCapsule = Map.groupBy(previews, preview => preview.capsuleId)
      for (const capsule of capsules) {
        await controller.reconcile(capsule, previewsByCapsule.get(capsule.id) ?? [])
      }
    })
  }

  public withdraw(ownerId: string, capsuleId: string): Promise<void> {
    return this.exclusive(async () => {
      const { store, controller } = this.dependencies
      for (const preview of await store.withdraw(ownerId, capsuleId)) {
        await controller.withdraw(preview)
      }
    })
  }

  public resume(ownerId: string, capsuleId: string): Promise<void> {
    return this.exclusive(() => this.dependencies.store.resume(ownerId, capsuleId))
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
