import { normalizeFailureDetails } from '../failures'
import type { CapsuleRuntimeFailureCode } from '@qiln/core/server'
import type { RuntimeReconciliationCandidate, UnconfirmedRuntimeObservation } from './types'

/**
 * Durable runtime diagnostic used when Qiln cannot prove one of the supported
 * stable provider states. `code` is the public catalog code persisted on the
 * capsule; `details` remain server-side.
 */
export class CapsuleRuntimeResolutionError extends Error {
  constructor(
    message: string,
    public readonly code: CapsuleRuntimeFailureCode,
    public readonly details: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'CapsuleRuntimeResolutionError'
  }
}

function describe(observation: UnconfirmedRuntimeObservation): Record<string, unknown> {
  return observation.kind === 'unavailable'
    ? {
        kind: observation.kind,
        error: normalizeFailureDetails(observation.error) ?? {
          message: 'Unknown provider observation failure.',
        },
      }
    : observation
}

/**
 * Creates the durable diagnostic for an unconfirmed reconciliation observation.
 *
 * Reconciliation policy remains in the reconciler. This only maps the selected
 * outcome into a stable diagnostic shape.
 */
export function createRuntimeReconciliationError(
  candidate: RuntimeReconciliationCandidate,
  observation: UnconfirmedRuntimeObservation,
): CapsuleRuntimeResolutionError {
  const details = {
    ownerId: candidate.ownerId,
    capsuleId: candidate.id,
    previousStatus: candidate.runtimeStatus,
    reconciliation: true,
    observation: describe(observation),
  }
  switch (observation.kind) {
    case 'missing':
      return new CapsuleRuntimeResolutionError(
        'The managed Incus instance for this capsule is missing.',
        'RUNTIME_MISSING',
        details,
      )
    case 'unsupported':
      return new CapsuleRuntimeResolutionError(
        `The managed Incus instance is in unsupported provider state '${observation.providerStatus}'.`,
        'RUNTIME_STATE_UNSUPPORTED',
        details,
      )
    case 'unavailable':
      return new CapsuleRuntimeResolutionError(
        'The Worker could not observe the capsule provider state.',
        'RUNTIME_OBSERVATION_UNAVAILABLE',
        details,
      )
  }
}
