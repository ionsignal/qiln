import type {
  CapsuleActorReference,
  CapsuleBlueprintDigest,
  CapsuleBlueprintPin,
  CapsuleCreateReceipt,
  CapsuleOperationRequestHash,
  CapsuleRootfsImagePin,
  CapsuleState,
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
