import { createRuntimeReconciliationError } from './resolution'
import type { CapsuleStateEventPublisher } from '../events'
import type { CapsuleRuntimeObserver } from './observer'
import type { CapsuleRuntimeRepository } from './repository'
import type { RuntimeReconciliationCandidate, RuntimeStateResult } from './types'

export interface CapsuleRuntimeReconcilerDependencies {
  repository: CapsuleRuntimeRepository
  events: CapsuleStateEventPublisher
  observer: CapsuleRuntimeObserver
}

/**
 * Reconciles live provider observations into durable capsule runtime state.
 *
 * Reconciliation is strictly observation-only. It never starts, stops, retries,
 * deletes, adopts, or otherwise mutates provider resources.
 */
export class CapsuleRuntimeReconciler {
  constructor(private readonly dependencies: CapsuleRuntimeReconcilerDependencies) {}

  /**
   * Candidates are processed serially so startup does not create an unbounded
   * provider-read burst and the resulting diagnostics remain easy to follow.
   */
  public async reconcile(): Promise<void> {
    for (const candidate of await this.dependencies.repository.listReconciliationCandidates()) {
      await this.reconcileCandidate(candidate)
    }
  }

  private async reconcileCandidate(candidate: RuntimeReconciliationCandidate): Promise<void> {
    const { repository, observer } = this.dependencies
    const observation = await observer.observe(candidate.ownerId, candidate.id)
    const base = {
      ownerId: candidate.ownerId,
      capsuleId: candidate.id,
      expectedStatus: candidate.runtimeStatus,
    }
    if (observation.kind === 'confirmed') {
      try {
        this.publish(
          candidate,
          await repository.recordConfirmed({
            ...base,
            confirmedStatus: observation.status,
            runtimeIp: observation.runtimeIp,
          }),
        )
      } catch (error: unknown) {
        console.warn(
          `[CapsuleRuntimeReconciler] Could not persist reconciled '${observation.status}' state for capsule '${candidate.id}'.`,
          error,
        )
      }
      return
    }
    if (
      observation.kind === 'unavailable' &&
      (candidate.runtimeStatus === 'online' || candidate.runtimeStatus === 'offline')
    ) {
      console.warn(
        `[CapsuleRuntimeReconciler] Could not observe stable capsule '${candidate.id}'. Preserving durable '${candidate.runtimeStatus}' state.`,
        observation.error,
      )
      return
    }
    const error = createRuntimeReconciliationError(candidate, observation)
    try {
      this.publish(candidate, await repository.recordError({ ...base, error, context: error.details }))
    } catch (persistenceError: unknown) {
      console.warn(
        `[CapsuleRuntimeReconciler] Could not persist reconciled runtime uncertainty for capsule '${candidate.id}'.`,
        persistenceError,
      )
    }
  }

  private publish(candidate: RuntimeReconciliationCandidate, result: RuntimeStateResult): void {
    if (result.changed) {
      this.dependencies.events.publishChanged(candidate.ownerId, result.capsule)
    }
  }
}
