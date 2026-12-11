import { CapsuleOperationType } from '@qiln/core/server'
import { CapsuleRuntimeObserver, CapsuleRuntimeReconciler, CapsuleRuntimeRepository } from '../runtime'
import { RuntimeAbandonment, RuntimeRepository, RuntimeSubmission, StartExecutor, StopExecutor } from '../operations/runtime'
import type { OperationSupervisor } from '../../../coordination'
import type { IncusClient } from '../../../incus/client/index'
import type { ProjectService } from '../../project'
import type { CapsuleOperationEventPublisher, CapsuleStateEventPublisher } from '../events'
import type { CapsuleOperationStepStore } from '../operations/shared'
import type { PreviewGate, PreviewService } from '../routing/preview'
import type { CapsuleChannel, CapsulePersistence, CapsuleTables } from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'

export interface ComposeRuntimeCapabilityOptions<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  persistence: CapsulePersistence<TDatabase, TTables>
  incus: IncusClient
  channel: CapsuleChannel
  project: ProjectService
  supervisor: OperationSupervisor
  operationSteps: CapsuleOperationStepStore<TDatabase, TTables>
  operationEvents: CapsuleOperationEventPublisher
  stateEvents: CapsuleStateEventPublisher
  previews: PreviewService
  previewGate: PreviewGate<TDatabase, TTables>
}

export interface ComposedRuntimeCapability {
  reconciler: CapsuleRuntimeReconciler
  start: RuntimeSubmission<'start'>
  stop: RuntimeSubmission<'stop'>
  abandonment: readonly [RuntimeAbandonment<'start'>, RuntimeAbandonment<'stop'>]
}

/**
 * Composes observation-only reconciliation and the durable start and stop
 * capabilities around one runtime observer.
 *
 * Persistence, submission, and abandonment share discriminator-bound mechanics.
 * The two explicit executors retain their different provider, SSH, and preview
 * workflows. Construction performs no SQL, provider work, or scheduling.
 */
export function composeRuntimeCapability<TDatabase extends PostgresJsDatabase, TTables extends CapsuleTables>(
  options: ComposeRuntimeCapabilityOptions<TDatabase, TTables>,
): ComposedRuntimeCapability {
  const observer = new CapsuleRuntimeObserver(options.incus, options.project)
  const reconciler = new CapsuleRuntimeReconciler({
    repository: new CapsuleRuntimeRepository(options.persistence),
    events: options.stateEvents,
    observer,
  })
  const startRepository = new RuntimeRepository<'start', TDatabase, TTables>({
    type: CapsuleOperationType.START,
    persistence: options.persistence,
  })
  const stopRepository = new RuntimeRepository<'stop', TDatabase, TTables>({
    type: CapsuleOperationType.STOP,
    persistence: options.persistence,
    previews: options.previewGate,
  })
  const shared = {
    steps: options.operationSteps,
    observer,
    previews: options.previews,
    incus: options.incus,
    project: options.project,
    channel: options.channel,
    operationEvents: options.operationEvents,
    stateEvents: options.stateEvents,
  }
  const startExecutor = new StartExecutor({ ...shared, repository: startRepository })
  const stopExecutor = new StopExecutor({ ...shared, repository: stopRepository })
  return {
    reconciler,
    start: new RuntimeSubmission<'start'>(
      startRepository,
      startExecutor,
      options.supervisor,
      options.operationEvents,
      options.stateEvents,
      () => options.incus.resources.gpus(),
    ),
    stop: new RuntimeSubmission<'stop'>(
      stopRepository,
      stopExecutor,
      options.supervisor,
      options.operationEvents,
      options.stateEvents,
    ),
    abandonment: [
      new RuntimeAbandonment<'start'>({
        repository: startRepository,
        operationEvents: options.operationEvents,
        stateEvents: options.stateEvents,
      }),
      new RuntimeAbandonment<'stop'>({
        repository: stopRepository,
        operationEvents: options.operationEvents,
        stateEvents: options.stateEvents,
      }),
    ],
  }
}
