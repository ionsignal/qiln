import { CapsuleNameSchema } from '@qiln/core/client'
import type {
  CapsuleOperationReceipt,
  CapsuleOperationSummary,
  CapsulePreview,
  CapsuleRuntimeStatus,
  CapsuleState,
  CapsuleSummary,
  SshAccessBlockReason,
  SshAccessState,
} from '@qiln/core/client'
import type { TagProps } from 'naive-ui'
import type { CapsuleStreamState } from './composables/useCapsuleContext'

export interface StatePresentation {
  label: string
  tone: NonNullable<TagProps['type']>
}

export const lifecycleStates = {
  provisioning: { label: 'Provisioning', tone: 'info' },
  active: { label: 'Active', tone: 'success' },
  destroying: { label: 'Destroying', tone: 'warning' },
  destroyed: { label: 'Destroyed', tone: 'default' },
  creation_failed: { label: 'Creation failed', tone: 'error' },
  cleanup_required: { label: 'Cleanup required', tone: 'error' },
} satisfies Record<CapsuleState['lifecycleStatus'], StatePresentation>

export const runtimeStates = {
  offline: { label: 'Offline', tone: 'default' },
  starting: { label: 'Starting', tone: 'info' },
  online: { label: 'Online', tone: 'success' },
  stopping: { label: 'Stopping', tone: 'warning' },
  snapshotting: { label: 'Creating snapshot', tone: 'info' },
  error: { label: 'Runtime error', tone: 'error' },
} satisfies Record<CapsuleRuntimeStatus, StatePresentation>

export const previewStates = {
  inactive: { label: 'Inactive', tone: 'default' },
  applying: { label: 'Applying route', tone: 'info' },
  verifying: { label: 'Verifying', tone: 'info' },
  active: { label: 'Verified', tone: 'success' },
  degraded: { label: 'Degraded', tone: 'warning' },
  removing: { label: 'Removing route', tone: 'warning' },
  cleanup_required: { label: 'Cleanup required', tone: 'error' },
} satisfies Record<CapsulePreview['status'], StatePresentation>

export const previewDescriptions = {
  inactive: 'No active preview route.',
  applying: 'Qiln is applying the preview route.',
  verifying: 'Qiln is checking the application and its preview route.',
  active: 'Qiln has recorded successful application and route verification.',
  degraded: 'The preview is degraded and cannot currently be opened.',
  removing: 'Qiln is withdrawing the preview route.',
  cleanup_required: 'The preview requires operator inspection before it can be used.',
} satisfies Record<CapsulePreview['status'], string>

export const operationStates = {
  accepted: { label: 'Accepted', tone: 'info' },
  running: { label: 'Running', tone: 'info' },
  completed: { label: 'Completed', tone: 'success' },
  failed: { label: 'Failed', tone: 'error' },
  cleanup_required: { label: 'Cleanup required', tone: 'error' },
} satisfies Record<CapsuleOperationSummary['status'], StatePresentation>

export const operationLabels = {
  create: 'Create capsule',
  destroy: 'Destroy capsule',
  snapshot_create: 'Create snapshot',
  start: 'Start capsule',
  stop: 'Stop capsule',
} satisfies Record<CapsuleOperationSummary['type'], string>

export const sshAccessStates = {
  enabled: { label: 'Available', tone: 'success' },
  blocked: { label: 'Blocked', tone: 'warning' },
} satisfies Record<SshAccessState, StatePresentation>

export const sshBlockReasons = {
  capsule_created: 'Access has not been enabled since the capsule was created.',
  capsule_stop: 'Access has been blocked since the capsule was last stopped.',
  snapshot_create: 'Access was blocked while a snapshot was created.',
  capsule_destroy: 'Access was blocked for capsule destruction.',
  admin_revoked: 'An administrator revoked access.',
  policy_failure: 'SSH policy blocked access.',
} satisfies Record<SshAccessBlockReason, string>

export const streamStates = {
  connecting: { label: 'Connecting live updates', tone: 'default' },
  live: { label: 'Live updates', tone: 'success' },
  interrupted: { label: 'Live updates interrupted', tone: 'warning' },
  disconnected: { label: 'Live updates stopped · refresh to reconnect', tone: 'error' },
} satisfies Record<CapsuleStreamState, StatePresentation>

const notRunning: StatePresentation = { label: 'Not running', tone: 'default' }

/**
 * Runtime state exists only while a capsule is active.
 */
export function runtimeState({ runtimeStatus }: CapsuleState): StatePresentation {
  return runtimeStatus === null ? notRunning : runtimeStates[runtimeStatus]
}

/**
 * Routine active lifecycle state adds no attention signal to the overview.
 */
export function lifecycleException({ lifecycleStatus }: CapsuleState): StatePresentation | null {
  return lifecycleStatus === 'active' ? null : lifecycleStates[lifecycleStatus]
}

/**
 * The current operation, or else the last terminal outcome.
 */
export function activity({ currentOperation, lastOutcome }: CapsuleSummary) {
  const operation = currentOperation ?? lastOutcome
  return operation === null ? null : { label: operationLabels[operation.type], state: operationStates[operation.status] }
}

/**
 * Validates against the Core name contract. Empty input is incomplete rather
 * than invalid.
 */
export function capsuleNameError(value: string): string | null {
  const name = value.trim()
  const result = CapsuleNameSchema.safeParse(name)
  return name === '' || result.success ? null : (result.error.issues[0]?.message ?? 'Invalid capsule name.')
}

/**
 * Explicit UTC formatting keeps server and browser rendering identical.
 */
export function formatTimestamp(value: string): string {
  return `${new Date(value).toISOString().slice(0, 19).replace('T', ' ')} UTC`
}

/**
 * Browser links use only Worker-issued URLs. Callers additionally gate opening
 * on their refresh state without rewriting persisted preview status.
 */
export function openablePreviews(previews: CapsulePreview[]): Array<CapsulePreview & { previewUrl: string }> {
  return previews.filter(
    (preview): preview is CapsulePreview & { previewUrl: string } =>
      preview.status === 'active' && preview.previewUrl !== null,
  )
}

export function previewSummary(previews: CapsulePreview[]): StatePresentation {
  if (previews.length === 0) {
    return { label: 'No preview records', tone: 'default' }
  }
  if (previews.some(preview => preview.status === 'cleanup_required')) {
    return previewStates.cleanup_required
  }
  if (previews.some(preview => preview.status === 'degraded')) {
    return previewStates.degraded
  }
  const readyCount = openablePreviews(previews).length
  if (readyCount > 0) {
    return {
      label: previews.length === 1 ? 'Ready' : `${readyCount} of ${previews.length} ready`,
      tone: readyCount === previews.length ? 'success' : 'info',
    }
  }
  const first = previews[0]
  if (first && previews.every(preview => preview.status === first.status)) {
    return first.status === 'active' ? { label: 'Verified · no link', tone: 'default' } : previewStates[first.status]
  }
  return { label: 'Not ready', tone: 'default' }
}

/**
 * A receipt proves durable acceptance or replay, never provider completion. A
 * replay of an operation that already failed is reported as that failure rather
 * than as a fresh acceptance.
 */
export function receiptNotice(receipt: CapsuleOperationReceipt): { type: 'success' | 'warning'; text: string } {
  const label = operationLabels[receipt.operationType]
  const status = receipt.operationStatus
  if (status === 'failed' || status === 'cleanup_required') {
    return { type: 'warning', text: `${label}: ${operationStates[status].label.toLowerCase()}.` }
  }
  return {
    type: 'success',
    text: status === 'completed' ? `${label} completed.` : `${label} ${receipt.replayed ? 'already accepted' : 'accepted'}.`,
  }
}
