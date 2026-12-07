import {
  CapsuleOperationStatus,
  CapsuleOperationType,
  CapsuleStartReceiptSchema,
  CapsuleStopReceiptSchema,
} from '@qiln/core/server'
import type { ZodType } from 'zod'
import { toCapsuleOperationTransition, toCapsuleState } from '../shared'
import type {
  LockedRuntimeOperation,
  RuntimeCapsuleRow,
  RuntimeFailureInput,
  RuntimeOperationRow,
  RuntimeOperationType,
  RuntimeReceipt,
  RuntimeTransition,
} from './types'

interface RuntimeDefinition<TOperation extends RuntimeOperationType> {
  type: TOperation
  action: 'start' | 'stop'
  initial: 'offline' | 'online'
  accepted: 'starting' | 'stopping'
  successful: 'online' | 'offline'
}

/**
 * These definitions describe fixed transitions, not configurable workflows.
 * Provider ordering and SSH/preview coordination stay in the two executors.
 */
export const definitions: {
  [TOperation in RuntimeOperationType]: RuntimeDefinition<TOperation>
} = {
  start: {
    type: CapsuleOperationType.START,
    action: 'start',
    initial: 'offline',
    accepted: 'starting',
    successful: 'online',
  },
  stop: {
    type: CapsuleOperationType.STOP,
    action: 'stop',
    initial: 'online',
    accepted: 'stopping',
    successful: 'offline',
  },
}

const receiptSchemas: {
  [TOperation in RuntimeOperationType]: ZodType<RuntimeReceipt<TOperation>>
} = {
  start: CapsuleStartReceiptSchema,
  stop: CapsuleStopReceiptSchema,
}

export function isNonterminal(status: RuntimeOperationRow['status']): boolean {
  return status === CapsuleOperationStatus.ACCEPTED || status === CapsuleOperationStatus.RUNNING
}

export function isActive(capsule: RuntimeCapsuleRow): boolean {
  return capsule.lifecycleStatus === 'active' && capsule.destroyedAt === null
}

/**
 * Basic ledger consistency is checked independently from the requested
 * transition. A nonterminal status cannot conceal terminal evidence.
 */
export function inspectOperation(operation: RuntimeOperationRow): string[] {
  const reasons: string[] = []
  if (
    operation.completedAt !== null ||
    operation.failedAt !== null ||
    operation.failureCode !== null ||
    operation.failureMessage !== null ||
    operation.failureDetails !== null
  ) {
    reasons.push('nonterminal_operation_contains_terminal_evidence')
  }
  if (operation.status === CapsuleOperationStatus.ACCEPTED && operation.executionStartedAt !== null) {
    reasons.push('accepted_operation_contains_execution_timestamp')
  }
  if (operation.status === CapsuleOperationStatus.RUNNING && operation.executionStartedAt === null) {
    reasons.push('running_operation_missing_execution_timestamp')
  }
  if (
    operation.providerMutationStartedAt !== null &&
    (operation.status !== CapsuleOperationStatus.RUNNING || operation.executionStartedAt === null)
  ) {
    reasons.push('provider_intent_without_running_execution')
  }
  return reasons
}

/**
 * Safe failure restores the previous stable runtime state. Any contradiction or
 * uncertainty fences the capsule as cleanup_required and is never retried.
 *
 * An abandoned provider intent is always uncertain. Only a live executor may
 * supply the positively observed previous runtime state.
 */
export function classify(
  { operation, capsule }: LockedRuntimeOperation,
  type: RuntimeOperationType,
  input: Pick<RuntimeFailureInput, 'disposition' | 'runtimeIp'>,
  origin: 'live' | 'abandoned',
): { cleanupRequired: boolean; reasons: string[] } {
  const reasons = inspectOperation(operation)
  const providerIntentRecorded = operation.providerMutationStartedAt !== null
  if (!isActive(capsule)) {
    reasons.push('capsule_no_longer_active')
  }
  if (capsule.runtimeStatus !== definitions[type].accepted) {
    reasons.push('capsule_no_longer_in_accepted_state')
  }
  if (type === CapsuleOperationType.START && capsule.runtimeStatus === 'starting' && capsule.runtimeIp !== null) {
    reasons.push('starting_capsule_retains_runtime_ip')
  }
  if (origin === 'abandoned') {
    if (providerIntentRecorded) {
      reasons.push('abandoned_provider_intent')
    }
  } else if (input.disposition === 'cleanup_required') {
    reasons.push('executor_reported_uncertainty')
  } else if (input.disposition === 'previous_confirmed') {
    if (!providerIntentRecorded) {
      reasons.push('runtime_observation_without_provider_intent')
    }
    if (type === CapsuleOperationType.STOP && input.runtimeIp === undefined) {
      reasons.push('confirmed_stop_failure_missing_runtime_observation')
    }
  } else if (providerIntentRecorded) {
    reasons.push('provider_intent_without_confirmed_previous_state')
  }
  return {
    cleanupRequired: reasons.length > 0,
    reasons,
  }
}

export function transition(operation: RuntimeOperationRow, capsule: RuntimeCapsuleRow): RuntimeTransition {
  return {
    operation: toCapsuleOperationTransition({
      ownerId: operation.ownerId,
      operationId: operation.id,
      operationType: operation.type,
      operationStatus: operation.status,
      capsuleId: operation.capsuleId,
    }),
    capsule: toCapsuleState(capsule),
  }
}

/**
 * The schema map preserves the concrete receipt type without asserting that a
 * union receipt is a start or stop receipt.
 */
export function receipt<TOperation extends RuntimeOperationType>(
  type: TOperation,
  operation: RuntimeOperationRow,
  replayed: boolean,
): RuntimeReceipt<TOperation> {
  return receiptSchemas[type].parse({
    operationId: operation.id,
    operationType: type,
    operationStatus: operation.status,
    capsuleId: operation.capsuleId,
    replayed,
  })
}
