import type {
  CapsuleActorReference,
  CapsuleChannel,
  CapsuleOperationRequestHash,
  CapsuleStartReceipt,
  CapsuleState,
  CapsuleStopReceipt,
  CapsuleTables,
} from '@qiln/core/server'
import type { IncusClient } from '../../../../incus/client'
import type { IncusGpu } from '../../../../incus/client/resources'
import type { ProjectService } from '../../../project'
import type { CapsuleOperationEventPublisher, CapsuleStateEventPublisher } from '../../events'
import type { PreviewService } from '../../routing/preview'
import type { CapsuleRuntimeObserver } from '../../runtime'
import type { CapsuleOperationStepStore, CapsuleOperationTransitionOutput } from '../shared'
import type { RuntimeRepository } from './persistence'

export type RuntimeOperationType = 'start' | 'stop'

export interface RuntimeReceipts {
  start: CapsuleStartReceipt
  stop: CapsuleStopReceipt
}

export type RuntimeReceipt<TOperation extends RuntimeOperationType> = RuntimeReceipts[TOperation]

export interface SubmitRuntimeInput {
  ownerId: string
  actor: CapsuleActorReference
  capsuleId: string
  idempotencyKey: string
}

export interface AcceptRuntimeInput extends SubmitRuntimeInput {
  requestHash: CapsuleOperationRequestHash
  gpus?: readonly IncusGpu[]
}

export interface RuntimeTransition {
  operation: CapsuleOperationTransitionOutput
  capsule: CapsuleState
}

export interface RuntimeAcceptance<TOperation extends RuntimeOperationType> extends RuntimeTransition {
  newlyAccepted: boolean
  receipt: RuntimeReceipt<TOperation>
}

export interface RuntimeExecutionInput {
  operationId: string
  ownerId: string
  capsuleId: string
  gpus: string[]
}

export interface RuntimeExecutor {
  execute(operationId: string): Promise<void>
}

export interface RuntimeExecutorDependencies<TOperation extends RuntimeOperationType> {
  repository: RuntimeRepository<TOperation>
  steps: CapsuleOperationStepStore
  observer: CapsuleRuntimeObserver
  previews: PreviewService
  incus: IncusClient
  project: ProjectService
  channel: CapsuleChannel
  operationEvents: CapsuleOperationEventPublisher
  stateEvents: CapsuleStateEventPublisher
}

export type RuntimeFailureDisposition = 'pre_provider' | 'previous_confirmed' | 'cleanup_required'

export interface RuntimeFailureInput {
  operationId: string
  error: unknown
  phase: string
  disposition: RuntimeFailureDisposition
  runtimeIp?: string | null
}

export type RuntimeOperationRow = CapsuleTables['capsuleOperations']['$inferSelect']
export type RuntimeCapsuleRow = CapsuleTables['capsules']['$inferSelect']

export interface LockedRuntimeOperation {
  operation: RuntimeOperationRow
  capsule: RuntimeCapsuleRow
}
