import type { CapsuleTables } from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type { CapsuleOperationReadService } from './read/operation'
import type { CapsuleReadService } from './read/service'
import type { CapsuleRuntimeReconciliationCoordinator } from './reconciliation'
import type { CapsuleRuntimeReconciler } from './runtime'
import type { CapsuleOperationAbandonmentCoordinator } from './operations/abandonment/coordinator'
import type { CapsuleCreateSubmissionService } from './operations/create/submission'
import type { DestroyCapsuleSubmissionService } from './operations/destroy/submission'
import type { RuntimeSubmission } from './operations/runtime/submission'
import type { SnapshotSubmission } from './operations/snapshot/submission'
import type { CapsuleSnapshotService } from './snapshot/service'
import type { PreviewService } from './routing/preview/service'

/**
 * Fully composed capsule capabilities exposed by one Worker runtime.
 *
 * Construction belongs to `composition/`. The facade receives ready-to-use
 * capabilities and contains no infrastructure wiring, persistence access,
 * provider access, handler registration, or lifecycle policy.
 */
export interface CapsuleServiceCapabilities<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  create: CapsuleCreateSubmissionService<TDatabase, TTables>
  destroy: DestroyCapsuleSubmissionService
  createSnapshot: SnapshotSubmission
  start: RuntimeSubmission<'start'>
  stop: RuntimeSubmission<'stop'>
  runtime: CapsuleRuntimeReconciler
  read: CapsuleReadService<TDatabase, TTables>
  history: CapsuleOperationReadService<TDatabase, TTables>
  snapshot: CapsuleSnapshotService
  preview: PreviewService
  reconciliation: CapsuleRuntimeReconciliationCoordinator
  abandonment: CapsuleOperationAbandonmentCoordinator
}

/**
 * Small public facade for the Worker capsule domain.
 *
 * Each mutation remains implemented by its operation-specific vertical slice.
 * This facade only exposes those capabilities and delegates startup abandonment
 * classification to the shared coordinator.
 */
export class CapsuleService<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  public readonly create: CapsuleCreateSubmissionService<TDatabase, TTables>
  public readonly destroy: DestroyCapsuleSubmissionService
  public readonly createSnapshot: SnapshotSubmission
  public readonly start: RuntimeSubmission<'start'>
  public readonly stop: RuntimeSubmission<'stop'>
  public readonly runtime: CapsuleRuntimeReconciler
  public readonly read: CapsuleReadService<TDatabase, TTables>
  public readonly history: CapsuleOperationReadService<TDatabase, TTables>
  public readonly snapshot: CapsuleSnapshotService
  public readonly preview: PreviewService
  public readonly reconciliation: CapsuleRuntimeReconciliationCoordinator

  private readonly abandonment: CapsuleOperationAbandonmentCoordinator

  constructor(capabilities: CapsuleServiceCapabilities<TDatabase, TTables>) {
    this.create = capabilities.create
    this.destroy = capabilities.destroy
    this.createSnapshot = capabilities.createSnapshot
    this.start = capabilities.start
    this.stop = capabilities.stop
    this.runtime = capabilities.runtime
    this.read = capabilities.read
    this.history = capabilities.history
    this.snapshot = capabilities.snapshot
    this.preview = capabilities.preview
    this.reconciliation = capabilities.reconciliation
    this.abandonment = capabilities.abandonment
  }

  /**
   * Classifies durable nonterminal operations left by an earlier Worker before
   * runtime reconciliation or command intake becomes available.
   *
   * Operation-local adapters continue to own classification transactions,
   * committed identity validation, and invalidation publication. The facade
   * performs no provider inspection, executor replay, compensation, or generic
   * aggregate restoration.
   */
  public async classifyAbandonedOperationsAtStartup(): Promise<void> {
    await this.abandonment.classifyAtStartup()
  }
}
