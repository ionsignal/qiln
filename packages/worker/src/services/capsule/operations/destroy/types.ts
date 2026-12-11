import type {
  CapsuleActorReference,
  CapsuleBlueprintPin,
  CapsuleDestroyOptions,
  CapsuleDestroyOptionsInput,
  CapsuleDestroyPlan,
  CapsuleDestroyReceipt,
  CapsuleDestroyResourcePlan,
  CapsuleOperationRequestHash,
  CapsulePlacementPin,
  CapsuleState,
  CapsuleTables,
} from '@qiln/core/server'
import type { CapsuleOperationTransitionOutput } from '../shared'

export type DestroyOperation = CapsuleTables['capsuleOperations']['$inferSelect']
export type DestroyCapsule = CapsuleTables['capsules']['$inferSelect']
export type DestroyResource = CapsuleTables['capsuleResources']['$inferSelect']
export type DestroyTarget = CapsuleTables['capsuleDestroyResources']['$inferSelect']
export type DestroySnapshot = CapsuleTables['capsuleSnapshots']['$inferSelect']
export type DestroySnapshotResource = CapsuleTables['capsuleSnapshotCreateResources']['$inferSelect']
export type DestroySnapshotReference = CapsuleTables['capsuleSnapshotResourceReferences']['$inferSelect']
export type DestroyPreview = CapsuleTables['capsulePreviews']['$inferSelect']

interface DestroyIdentity {
  ownerId: string
  actor: CapsuleActorReference
  capsuleId: string
  idempotencyKey: string
}

export type SubmitDestroyCapsuleInput = DestroyIdentity & CapsuleDestroyOptionsInput

export type AcceptDestroyCapsuleOperationInput = DestroyIdentity &
  CapsuleDestroyOptions & {
    requestHash: CapsuleOperationRequestHash
  }

export interface DestroyCapsuleTerminalResult {
  operation: CapsuleOperationTransitionOutput
  capsule: CapsuleState
}

export interface DestroyCapsuleRepositoryResult extends DestroyCapsuleTerminalResult {
  newlyAccepted: boolean
  receipt: CapsuleDestroyReceipt
}

/**
 * Immutable capsule provenance establishes the managed footprint independently
 * from the success or failure of the operation that attempted to create it. The
 * placement pin, not the live host bindings, supplies the storage pool.
 */
export interface DestroyProof {
  capsule: DestroyCapsule
  origin: DestroyOperation
  blueprint: CapsuleBlueprintPin
  placement: CapsulePlacementPin
}

/**
 * Ordering is derived during this invocation. The durable plan independently
 * binds the complete, unordered target set.
 */
export interface DestroyPlan {
  document: CapsuleDestroyPlan
  ordered: CapsuleDestroyResourcePlan[]
}

export interface DestroyExecution {
  operationId: string
  ownerId: string
  capsuleId: string
  force: boolean
  targets: DestroyTarget[]
}
