<template>
  <n-popconfirm
    v-if="control !== null && (!compact || currentOperation === null)"
    :disabled="!available || control.action === 'start'"
    positive-text="Stop capsule"
    negative-text="Keep running"
    :positive-button-props="{ type: 'warning', loading: submitting === 'stop' }"
    @positive-click="() => context.stop(capsule.capsuleId)">
    <template #trigger>
      <n-button
        size="small"
        :type="control.type"
        ghost
        style="align-self: flex-end"
        :disabled="!available"
        :loading="submitting === control.action"
        :title="hint ?? (compact ? `${control.label} capsule` : undefined)"
        :aria-label="`${control.label} capsule ${capsule.name}`"
        @click="control.action === 'start' && start()">
        <template #icon><icon :path="control.icon" :size="14" aria-hidden="true" /></template>
        <template v-if="!compact" #default>{{ control.label }}</template>
      </n-button>
    </template>
    <div style="max-width: 320px">
      Stop capsule “{{ capsule.name }}”? Qiln blocks SSH access and withdraws previews before stopping the
      runtime. Active SSH sessions will disconnect; SSH key bindings are kept. External side effects are not
      reversed.
    </div>
  </n-popconfirm>
  <n-text v-if="hint && !compact" depth="3" role="status" aria-live="polite">
    {{ hint }}
  </n-text>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { NButton, NPopconfirm, NText } from 'naive-ui'
  import { mdiPlay, mdiStop } from '@mdi/js'
  import type { CapsuleCurrentOperation, CapsuleState } from '@qiln/core/client'
  import { useCapsuleContext } from '../../composables/useCapsuleContext'
  import { runtimeStates } from '../../presentation'
  import { Icon } from '../Icon'

  const props = defineProps<{
    capsule: CapsuleState
    currentOperation: CapsuleCurrentOperation | null
    compact?: boolean
  }>()

  const emit = defineEmits<{
    (event: 'start'): void
  }>()

  const controls = {
    offline: { action: 'start', label: 'Start', type: 'primary', icon: mdiPlay },
    online: { action: 'stop', label: 'Stop', type: 'warning', icon: mdiStop },
  } as const
  const context = useCapsuleContext()
  const submitting = computed(() => context.pending(props.capsule.capsuleId))
  const available = computed(() => hint.value === undefined)
  const control = computed(() => {
    const { runtimeStatus } = props.capsule
    return runtimeStatus === 'offline' || runtimeStatus === 'online' ? controls[runtimeStatus] : null
  })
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
    if (control.value === null) {
      return `Controls unavailable: ${runtimeStates[runtimeStatus].label.toLowerCase()}.`
    }
    return undefined
  })

  async function start(): Promise<void> {
    const receipt = await context.start(props.capsule.capsuleId)
    if (receipt && context.refreshError.value === null) {
      emit('start')
    }
  }
</script>
