import type {
  CapsuleActorReference,
  CapsuleBlueprintDigest,
  CapsuleBlueprintPin,
  CapsuleCreateReceipt,
  CapsuleOperationRequestHash,
  CapsulePlacementPin,
  CapsuleRootfsImagePin,
  CapsuleState,
  CapsuleVolumeSourcePins,
  SeedRecipeBundle,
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
  placementPin: CapsulePlacementPin
  volumeSources: CapsuleVolumeSourcePins
  recipe: SeedRecipeBundle | null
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
 * lock. Placement is resolved against the current host bindings, because the
 * fork is a new capsule on this host, and the observed volume source pins are
 * supplied beside it.
 */
export interface CapsuleForkAcceptanceInput extends CapsuleForkSubmissionInput {
  sourceCapsuleId: string
  requestHash: CapsuleOperationRequestHash
  placementPin: CapsulePlacementPin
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

/**
 * Recipe installation reloaded from durable acceptance. `directory` is the
 * mount path of the Blueprint volume the recipe installs into.
 */
export interface CapsuleCreateRecipe {
  bundle: SeedRecipeBundle
  directory: string
}

export interface CapsuleCreateExecutionInput {
  operationId: string
  capsuleId: string
  ownerId: string
  name: string
  blueprintPin: CapsuleBlueprintPin
  rootfsImagePin: CapsuleRootfsImagePin
  placementPin: CapsulePlacementPin
  volumeSources: CapsuleVolumeSourcePins
  recipe: CapsuleCreateRecipe | null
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
