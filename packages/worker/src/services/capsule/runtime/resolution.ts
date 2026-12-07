import { normalizeFailureDetails } from '../failures'
import type { RuntimeReconciliationCandidate, UnconfirmedRuntimeObservation } from './types'

export const CAPSULE_BRANCH_RUNTIME_INSTANCE_MISSING_ERROR_CODE = 'CAPSULE_BRANCH_RUNTIME_INSTANCE_MISSING'
export const CAPSULE_BRANCH_RUNTIME_PROVIDER_STATE_UNSUPPORTED_ERROR_CODE =
  'CAPSULE_BRANCH_RUNTIME_PROVIDER_STATE_UNSUPPORTED'
export const CAPSULE_BRANCH_RUNTIME_OBSERVATION_UNAVAILABLE_ERROR_CODE =
  'CAPSULE_BRANCH_RUNTIME_OBSERVATION_UNAVAILABLE'

/**
 * Durable runtime diagnostic used when Qiln cannot prove one of the supported
 * stable provider states.
 */
export class CapsuleRuntimeResolutionError extends Error {
  constructor(
    message: string,
    public readonly code: string,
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
        CAPSULE_BRANCH_RUNTIME_INSTANCE_MISSING_ERROR_CODE,
        details,
      )
    case 'unsupported':
      return new CapsuleRuntimeResolutionError(
        `The managed Incus instance is in unsupported provider state '${observation.providerStatus}'.`,
        CAPSULE_BRANCH_RUNTIME_PROVIDER_STATE_UNSUPPORTED_ERROR_CODE,
        details,
      )
    case 'unavailable':
      return new CapsuleRuntimeResolutionError(
        'The Worker could not observe the capsule provider state.',
        CAPSULE_BRANCH_RUNTIME_OBSERVATION_UNAVAILABLE_ERROR_CODE,
        details,
      )
  }
}
