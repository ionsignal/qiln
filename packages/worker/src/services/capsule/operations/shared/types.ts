import type {
  CapsuleActorReference,
  CapsuleOperationFailureCode,
  CapsuleOperationStatusValue,
  CapsuleOperationStepStatusValue,
  CapsuleOperationTypeValue,
  CapsuleState,
} from '@qiln/core/server'

/**
 * Read-only durable operation shape used by operation repositories and startup
 * abandoned-operation classification.
 *
 * PostgreSQL remains authoritative. This record does not authorize execution,
 * replay, retry, aggregate restoration, or provider mutation.
 *
 * Operation-specific immutable input and committed-result references belong to
 * extension tables loaded by operation-specific repositories. Destroy force
 * policy is retained directly from the base ledger for deterministic execution
 * and abandonment classification.
 */
export interface PersistedCapsuleOperation {
  id: string
  ownerId: string
  actor: CapsuleActorReference
  capsuleId: string
  type: CapsuleOperationTypeValue
  status: CapsuleOperationStatusValue
  idempotencyKey: string
  requestHash: string
  destroyForce: boolean
  destroyForceReason: string | null
  destroyForceAcknowledged: boolean
  acceptedAt: Date
  executionStartedAt: Date | null
  providerMutationStartedAt: Date | null
  completedAt: Date | null
  failedAt: Date | null
  failureCode: CapsuleOperationFailureCode | null
  failureDetails: Record<string, unknown> | null
  createdAt: Date
  updatedAt: Date
}

/**
 * Generic committed operation identity suitable for operation invalidation
 * events.
 *
 * Operation-specific repositories may extend their committed outputs with
 * capsule state or snapshot references. The shared publisher consumes only
 * fields common to every operation. Actor provenance is omitted because clients
 * refetch authoritative operation summaries after invalidation.
 */
export interface CapsuleOperationTransitionOutput {
  ownerId: string
  operationId: string
  operationType: CapsuleOperationTypeValue
  operationStatus: CapsuleOperationStatusValue
  capsuleId: string
}

/**
 * Committed result of one operation transition: the operation identity and the
 * resulting client-safe capsule state, ready for invalidation publication.
 */
export interface CapsuleOperationOutcome {
  operation: CapsuleOperationTransitionOutput
  capsule: CapsuleState
}

/**
 * Mechanical identity for one operation-step accounting row.
 *
 * A step row is an inspection record only. It is never an execution checkpoint
 * and cannot authorize work to resume, retry, skip, or replay.
 */
export interface CapsuleOperationStepInput {
  operationId: string
  capsuleId: string
  ownerId: string
  stepKey: string
  metadata?: Record<string, unknown>
}

/**
 * Committed step identity and status published as an invalidation hint.
 * Failure diagnostics are deliberately absent.
 */
export interface CapsuleOperationStepTransition {
  ownerId: string
  capsuleId: string
  operationId: string
  stepKey: string
  stepStatus: CapsuleOperationStepStatusValue
}

export interface AbandonedOperationStepFailureInput {
  operationId: string
  failureCode: string
  failureMessage: string
  context: Record<string, unknown>
}
