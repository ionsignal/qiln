<template>
  <n-flex vertical :size="8">
    <n-flex v-if="action !== null" justify="end">
      <n-tooltip v-if="action === 'start'">
        <template #trigger>
          <n-button
            size="tiny"
            type="primary"
            ghost
            :disabled="!available"
            :loading="submitting === 'start'"
            aria-label="Start capsule"
            @click="context.start(capsule.capsuleId)">
            <template #icon><icon :path="mdiPlay" :size="14" aria-hidden="true" /></template>
          </n-button>
        </template>
        Start capsule
      </n-tooltip>
      <n-popconfirm
        v-else
        :disabled="!available"
        positive-text="Stop capsule"
        negative-text="Keep running"
        :positive-button-props="{ type: 'warning', loading: submitting === 'stop' }"
        @positive-click="() => context.stop(capsule.capsuleId)">
        <template #trigger>
          <n-tooltip>
            <template #trigger>
              <n-button
                size="tiny"
                type="warning"
                ghost
                :disabled="!available"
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
    <n-text v-if="hint" depth="3" role="status" aria-live="polite">
      {{ hint }}
    </n-text>
  </n-flex>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { NButton, NFlex, NPopconfirm, NText, NTooltip } from 'naive-ui'
  import { mdiPlay, mdiStop } from '@mdi/js'
  import type { CapsuleCurrentOperation, CapsuleState } from '@qiln/core/client'
  import { useCapsuleContext } from '../../composables/useCapsuleContext'
  import { runtimeStates } from '../../presentation'
  import { Icon } from '../Icon'

  const props = defineProps<{
    capsule: CapsuleState
    currentOperation: CapsuleCurrentOperation | null
  }>()

  const context = useCapsuleContext()
  const submitting = computed(() => context.pending(props.capsule.capsuleId))
  const action = computed(() => {
    if (submitting.value === 'start' || submitting.value === 'stop') {
      return submitting.value
    }
    const { runtimeStatus } = props.capsule
    return runtimeStatus === 'offline' ? 'start' : runtimeStatus === 'online' ? 'stop' : null
  })
  const available = computed(
    () => props.currentOperation === null && submitting.value === null && context.refreshError.value === null,
  )
  const hint = computed(() => {
    const { runtimeStatus } = props.capsule
    if (submitting.value !== null) {
      return 'Submitting. Acceptance does not mean execution has completed.'
    }
    if (context.refreshError.value !== null) {
      return 'Refresh capsule state before submitting another operation.'
    }
    if (props.currentOperation !== null) {
      return 'Controls unavailable during a capsule operation.'
    }
    if (runtimeStatus === null) {
      return 'Controls require an active capsule.'
    }
    if (action.value === null) {
      return `Controls unavailable: ${runtimeStates[runtimeStatus].label.toLowerCase()}.`
    }
    return ''
  })
</script>

<style scoped>
  .stop-confirmation {
    max-width: 320px;
  }
</style>
