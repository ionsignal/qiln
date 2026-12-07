<template>
  <n-flex vertical :size="8">
    <n-flex v-if="visibleAction !== null" justify="end">
      <n-tooltip v-if="visibleAction === 'start'">
        <template #trigger>
          <n-button
            size="tiny"
            type="primary"
            ghost
            :disabled="!canStart"
            :loading="submitting === 'start'"
            aria-label="Start capsule"
            @click="submit('start')">
            <template #icon><icon :path="mdiPlay" :size="14" aria-hidden="true" /></template>
          </n-button>
        </template>
        Start capsule
      </n-tooltip>
      <n-popconfirm
        v-else
        :disabled="!canStop"
        positive-text="Stop capsule"
        negative-text="Keep running"
        :positive-button-props="{ type: 'warning', loading: submitting === 'stop' }"
        @positive-click="submit('stop')">
        <template #trigger>
          <n-tooltip>
            <template #trigger>
              <n-button
                size="tiny"
                type="warning"
                ghost
                :disabled="!canStop"
                :loading="submitting === 'stop'"
                aria-label="Stop capsule">
                <template #icon><icon :path="mdiStop" :size="14" aria-hidden="true" /></template>
              </n-button>
            </template>
            Stop capsule
          </n-tooltip>
        </template>
        <div class="stop-confirmation">
          Stop capsule “{{ capsule.name }}”? Qiln blocks SSH access and withdraws previews before stopping the
          runtime. Active SSH sessions will disconnect; SSH key bindings are kept. External side effects are not
          reversed.
        </div>
      </n-popconfirm>
    </n-flex>
    <n-text v-if="controlHint" depth="3" role="status" aria-live="polite">
      {{ controlHint }}
    </n-text>
  </n-flex>
</template>

<script setup lang="ts">
  import { computed, ref } from 'vue'
  import { NButton, NFlex, NPopconfirm, NText, NTooltip, useMessage } from 'naive-ui'
  import { isTRPCClientError } from '@trpc/client'
  import { mdiPlay, mdiStop } from '@mdi/js'
  import type { CapsuleCurrentOperation, CapsuleOperationIdempotencyKey, CapsuleState } from '@qiln/core/client'
  import { useCapsuleContext } from '../../composables/useCapsules'
  import { createIdempotencyKey } from '../../utils/idempotency'
  import { Icon } from '../Icon'
  import { operationLabels, operationStates, runtimeStates } from './state'

  type RuntimeAction = 'start' | 'stop'

  interface PendingIntent {
    action: RuntimeAction
    capsuleId: string
    idempotencyKey: CapsuleOperationIdempotencyKey
  }

  const props = defineProps<{
    capsule: CapsuleState
    currentOperation: CapsuleCurrentOperation | null
  }>()

  const message = useMessage()
  const capsules = useCapsuleContext()
  const { refreshing, refreshError } = capsules
  const submitting = ref<RuntimeAction | null>(null)
  const pendingIntent = ref<PendingIntent | null>(null)

  // Runtime status is non-null only while the capsule is active.
  const controlsAvailable = computed(
    () =>
      props.currentOperation === null &&
      submitting.value === null &&
      !refreshing.value &&
      refreshError.value === null,
  )
  const canStart = computed(() => controlsAvailable.value && props.capsule.runtimeStatus === 'offline')
  const canStop = computed(() => controlsAvailable.value && props.capsule.runtimeStatus === 'online')
  const visibleAction = computed<RuntimeAction | null>(() => {
    if (submitting.value !== null) {
      return submitting.value
    }
    if (props.capsule.runtimeStatus === 'offline') {
      return 'start'
    }
    return props.capsule.runtimeStatus === 'online' ? 'stop' : null
  })

  const controlHint = computed(() => {
    const { runtimeStatus } = props.capsule
    if (submitting.value !== null) {
      return 'Submitting. Acceptance does not mean execution has completed.'
    }
    if (refreshError.value !== null) {
      return 'Refresh capsule state before submitting another operation.'
    }
    if (props.currentOperation !== null) {
      return 'Controls unavailable during a capsule operation.'
    }
    if (runtimeStatus === null) {
      return 'Controls require an active capsule.'
    }
    if (refreshing.value) {
      return 'Refreshing capsule state.'
    }
    if (runtimeStatus !== 'online' && runtimeStatus !== 'offline') {
      return `Controls unavailable: ${runtimeStates[runtimeStatus].label.toLowerCase()}.`
    }
    return ''
  })

  function resolveIntent(action: RuntimeAction): PendingIntent | null {
    const capsuleId = props.capsule.capsuleId
    const pending = pendingIntent.value
    if (pending?.action === action && pending.capsuleId === capsuleId) {
      return pending
    }
    const idempotencyKey = createIdempotencyKey()
    if (idempotencyKey === null) {
      return null
    }
    const intent: PendingIntent = { action, capsuleId, idempotencyKey }
    pendingIntent.value = intent
    return intent
  }

  async function submit(action: RuntimeAction): Promise<boolean> {
    if (action === 'start' ? !canStart.value : !canStop.value) {
      return false
    }
    const intent = resolveIntent(action)
    if (intent === null) {
      message.error('Unable to generate an operation key. Use a modern browser in a secure context.')
      return false
    }
    submitting.value = action
    try {
      const receipt = await capsules[action]({
        capsuleId: intent.capsuleId,
        idempotencyKey: intent.idempotencyKey,
      })
      pendingIntent.value = null
      const label = operationLabels[receipt.operationType]
      if (receipt.operationStatus === 'failed' || receipt.operationStatus === 'cleanup_required') {
        message.warning(`${label}: ${operationStates[receipt.operationStatus].label.toLowerCase()}.`)
      } else if (receipt.operationStatus === 'completed') {
        message.success(`${label} completed.`)
      } else {
        message.success(`${label} ${receipt.replayed ? 'already accepted' : 'accepted'}.`)
      }
      return true
    } catch (error: unknown) {
      message.error(
        isTRPCClientError(error)
          ? error.message
          : 'The capsule submission could not be confirmed. Refresh state before retrying.',
      )
      return false
    } finally {
      submitting.value = null
    }
  }
</script>

<style scoped>
  .stop-confirmation {
    max-width: 320px;
  }
</style>
