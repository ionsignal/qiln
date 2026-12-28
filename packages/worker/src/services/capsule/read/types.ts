import type { CapsuleOperationsList, CapsuleSeedRole, CapsuleTables, SeedBuildStatus } from '@qiln/core/server'

export type CapsuleRow = CapsuleTables['capsules']['$inferSelect']
export type OperationRow = CapsuleTables['capsuleOperations']['$inferSelect']
export type PreviewRow = CapsuleTables['capsulePreviews']['$inferSelect']

export type OperationPageRequest = Omit<CapsuleOperationsList, 'target'>

export type StepRow = Pick<
  CapsuleTables['capsuleOperationSteps']['$inferSelect'],
  'stepKey' | 'status' | 'startedAt' | 'completedAt' | 'failedAt'
>

export interface SeedRow {
  role: CapsuleSeedRole
  status: SeedBuildStatus
  builderOperationId: string
  manifest: string
}

export interface OperationScope {
  operation: OperationRow
  isFork: boolean
  seed: SeedRow | null
}


export interface CapsuleReadScope {
  capsule: CapsuleRow
  operation: OperationRow | null
  outcome: OperationRow | null
  previews: PreviewRow[]
}
