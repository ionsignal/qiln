import type {
  CapsuleActorReference,
  CapsuleBlueprintDigest,
  CapsuleBlueprintPin,
  CapsuleCreateReceipt,
  CapsuleOperationRequestHash,
  CapsulePlacementPin,
  CapsuleRootfsImagePin,
  CapsuleVolumeSourcePins,
  SeedRecipeBundle,
} from '@qiln/core/server'
import type { SeedUse } from '../../../seed'
import type { CapsuleOperationOutcome } from '../shared'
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

export interface CapsuleCreateAcceptanceResult extends CapsuleOperationOutcome {
  newlyAccepted: boolean
  receipt: CapsuleCreateReceipt
}

/**
 * Effective execution sources are reconstructed from immutable capsule inputs
 * and, for a consumer, its write-once seed resolution. The capsule's accepted
 * source map is never rewritten.
 */
export interface CapsuleCreateExecutionInput {
  operationId: string
  capsuleId: string
  ownerId: string
  name: string
  blueprintPin: CapsuleBlueprintPin
  rootfsImagePin: CapsuleRootfsImagePin
  placementPin: CapsulePlacementPin
  volumeSources: CapsuleVolumeSourcePins
  seed: SeedUse | null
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
  publicationUncertain: boolean
  completionAttempted: boolean
  compensation: CapsuleCreateCompensationResult | null
}
