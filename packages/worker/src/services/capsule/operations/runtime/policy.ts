import {
  CapsuleOperationType,
  CapsuleStartReceiptSchema,
  CapsuleStopReceiptSchema,
  inspectOperationLedger,
} from '@qiln/core/server'
import type { ZodType } from 'zod'
import { IncusError } from '../../../../errors'
import { isObservedTerminalProviderFailure } from '../../../../incus/client/transport/response'
import { normalizeFailureDetails } from '../../failures'
import type { CapsuleRuntimeObservation } from '../../runtime'
import type {
  LockedRuntimeOperation,
  RuntimeCapsuleRow,
  RuntimeFailureInput,
  RuntimeOperationRow,
  RuntimeOperationType,
  RuntimeReceipt,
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

type MutationResult =
  | { ok: true; runtimeIp: string | null }
  | { ok: false; error: IncusError; runtimeIp: string | null }

/**
 * A state read cannot settle an outstanding mutation. The only recoverable
 * rejection is a known terminal failure with a confirmed previous state.
 * All other failures throw while the executor still holds cleanup disposition.
 */
export async function observeMutation(
  action: 'patch_devices' | 'start' | 'stop',
  mutate: () => Promise<void>,
  observe: () => Promise<CapsuleRuntimeObservation>,
): Promise<MutationResult> {
  const previous = action === 'stop' ? 'online' : 'offline'
  const expected = action === 'start' ? 'online' : 'offline'
  let rejected: IncusError | undefined
  try {
    await mutate()
  } catch (error: unknown) {
    if (!isObservedTerminalProviderFailure(error)) {
      throw new IncusError(`Incus ${action} outcome is uncertain.`, 'TRANSPORT_ERROR', {
        action,
        uncertainProviderOutcome: true,
        terminalProviderStateObserved: false,
        providerError: normalizeFailureDetails(error) ?? null,
      })
    }
    rejected = error
  }
  const observation = await observe()
  if (observation.kind === 'confirmed') {
    if (rejected && observation.status === previous) {
      return { ok: false, error: rejected, runtimeIp: observation.runtimeIp }
    }
    if (!rejected && observation.status === expected) {
      return { ok: true, runtimeIp: observation.runtimeIp }
    }
  }
  throw new IncusError(`Runtime observation did not confirm the Incus ${action} outcome.`, 'CONFLICT', {
    action,
    expected: rejected ? previous : expected,
    mutation: rejected ? 'rejected' : 'succeeded',
    providerError: normalizeFailureDetails(rejected) ?? null,
    observation: normalizeFailureDetails(observation),
    uncertainProviderOutcome: true,
  })
}

export function isActive(capsule: RuntimeCapsuleRow): boolean {
  return capsule.lifecycleStatus === 'active' && capsule.destroyedAt === null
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
  input: Pick<RuntimeFailureInput, 'disposition' | 'runtimeIp' | 'error'>,
  origin: 'live' | 'abandoned',
): { cleanupRequired: boolean; reasons: string[] } {
  const reasons = inspectOperationLedger(operation)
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
    if (!isObservedTerminalProviderFailure(input.error)) {
      reasons.push('previous_state_without_terminal_provider_failure')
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
