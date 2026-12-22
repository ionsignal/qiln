import type { CapsuleOperationsList, CapsuleTables } from '@qiln/core/server'

export type CapsuleRow = CapsuleTables['capsules']['$inferSelect']
export type OperationRow = CapsuleTables['capsuleOperations']['$inferSelect']
export type StepRow = CapsuleTables['capsuleOperationSteps']['$inferSelect']
export type PreviewRow = CapsuleTables['capsulePreviews']['$inferSelect']

export type OperationPageRequest = Omit<CapsuleOperationsList, 'target'>

/**
 * Internal rows stay inside the Worker. Public projections explicitly select
 * safe fields rather than spreading persistence records. `operation` is the
 * nonterminal fence holder; `outcome` is the most recently accepted terminal
 * operation.
 */
export interface CapsuleReadScope {
  capsule: CapsuleRow
  operation: OperationRow | null
  outcome: OperationRow | null
  previews: PreviewRow[]
}
