import type { CapsuleRuntimeStatus, CapsuleState } from '@qiln/core/server'
import type { CapsuleRuntimeResolutionError } from './resolution'

/**
 * Normalized provider-observation vocabulary consumed by runtime policy.
 *
 * Provider-specific state interpretation belongs to the observer. Persistence,
 * reconciliation, and operation execution operate only on these outcomes.
 */
export type CapsuleRuntimeObservation =
  | {
      kind: 'confirmed'
      status: 'online'
      runtimeIp: string | null
      providerStatus: 'Running'
    }
  | {
      kind: 'confirmed'
      status: 'offline'
      runtimeIp: null
      providerStatus: 'Stopped'
    }
  | {
      kind: 'missing'
    }
  | {
      kind: 'unsupported'
      providerStatus: string
    }
  | {
      kind: 'unavailable'
      error: unknown
    }

export type UnconfirmedRuntimeObservation = Exclude<CapsuleRuntimeObservation, { kind: 'confirmed' }>

/**
 * Active capsule selected for observation-only startup reconciliation.
 */
export interface RuntimeReconciliationCandidate {
  id: string
  ownerId: string
  runtimeStatus: CapsuleRuntimeStatus
}

export interface ConfirmedRuntimeInput {
  ownerId: string
  capsuleId: string
  expectedStatus: CapsuleRuntimeStatus
  confirmedStatus: 'online' | 'offline'
  runtimeIp: string | null
}

export interface RuntimeErrorInput {
  ownerId: string
  capsuleId: string
  expectedStatus: CapsuleRuntimeStatus
  error: CapsuleRuntimeResolutionError
  context: Record<string, unknown>
}

export interface RuntimeStateResult {
  capsule: CapsuleState
  changed: boolean
}
