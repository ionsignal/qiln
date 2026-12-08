import type {
  CapsuleActorReference,
  CapsuleBlueprintDigest,
  CapsuleBlueprintPin,
  CapsuleCreateReceipt,
  CapsuleOperationRequestHash,
  CapsuleRootfsImagePin,
  CapsuleState,
  CapsuleVolumeSourcePins,
} from '@qiln/core/server'
import type { CapsuleOperationTransitionOutput } from '../shared'
import type { CapsuleCreatePhase } from './execution/phases'

export interface CapsuleCreateSubmissionInput {
  ownerId: string
  actor: CapsuleActorReference
  name: string
  idempotencyKey: string
  blueprintName: string
  blueprintDigest: CapsuleBlueprintDigest
  cpu: string
  memory: string
}

export interface CapsuleCreateAcceptanceInput extends CapsuleCreateSubmissionInput {
  requestHash: CapsuleOperationRequestHash
  blueprintPin: CapsuleBlueprintPin
  rootfsImagePin: CapsuleRootfsImagePin
  volumeSources: CapsuleVolumeSourcePins
}

export interface CapsuleForkSubmissionInput {
  ownerId: string
  actor: CapsuleActorReference
  snapshotId: string
  name: string
  idempotencyKey: string
}

/**
 * Blueprint, rootfs, and sizing are inherited from the source capsule under its
 * lock, so only the observed volume source pins are supplied.
 */
export interface CapsuleForkAcceptanceInput extends CapsuleForkSubmissionInput {
  sourceCapsuleId: string
  requestHash: CapsuleOperationRequestHash
  volumeSources: CapsuleVolumeSourcePins
}

export interface CapsuleCreateTerminalResult {
  operation: CapsuleOperationTransitionOutput
  capsule: CapsuleState
}

export interface CapsuleCreateAcceptanceResult extends CapsuleCreateTerminalResult {
  newlyAccepted: boolean
  receipt: CapsuleCreateReceipt
}

export interface CapsuleCreateExecutionInput {
  operationId: string
  capsuleId: string
  ownerId: string
  name: string
  blueprintPin: CapsuleBlueprintPin
  rootfsImagePin: CapsuleRootfsImagePin
  volumeSources: CapsuleVolumeSourcePins
  cpu: string
  memory: string
}

export interface CapsuleCreateOperationContext {
  readonly operationId: string
  readonly capsuleId: string
  readonly ownerId: string
  readonly name: string
  readonly namespace: string
}

export interface CapsuleCreateCompensationFailure {
  phase: typeof CapsuleCreatePhase.COMPENSATION
  action: string
  code: string
  message: string
  resourceId: string
  resourceKey: string
  details?: Record<string, unknown>
}

export interface CapsuleCreateCompensationResult {
  fullyCompensated: boolean
  failures: CapsuleCreateCompensationFailure[]
}

export interface CapsuleCreateFailureInput {
  operationId: string
  error: unknown
  phase: CapsuleCreatePhase
  providerIntentConfirmed: boolean
  providerOwnershipUncertain: boolean
  completionAttempted: boolean
  compensation: CapsuleCreateCompensationResult | null
}
