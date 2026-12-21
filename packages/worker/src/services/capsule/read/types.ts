import type { CapsuleTables } from '@qiln/core/server'

export type CapsuleRow = CapsuleTables['capsules']['$inferSelect']
export type OperationRow = CapsuleTables['capsuleOperations']['$inferSelect']
export type PreviewRow = CapsuleTables['capsulePreviews']['$inferSelect']

/**
 * Internal rows stay inside the Worker. Public projections explicitly select
 * safe fields rather than spreading persistence records. `current` is the 
 * nonterminal fence holder; `outcome` is the most recently accepted terminal
 * operation.
 */
export interface CapsuleReadScope {
  capsule: CapsuleRow
  current: OperationRow | null
  outcome: OperationRow | null
  previews: PreviewRow[]
}
