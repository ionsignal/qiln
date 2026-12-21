<template>
  <n-popconfirm
    :disabled="!available"
    positive-text="Destroy capsule"
    negative-text="Cancel"
    :positive-button-props="{ type: 'error', loading: submitting }"
    @positive-click="() => context.destroy(capsule.capsuleId)">
    <template #trigger>
      <n-button size="small" type="error" secondary :disabled="!available" :loading="submitting" :title="hint">
        Destroy
      </n-button>
    </template>
    <div class="destroy-confirmation">
      Destroy capsule “{{ capsule.name }}”? Qiln deletes its instance, managed volumes, snapshots, and preview routes.
      External bind mount contents are untouched. This cannot be undone.
    </div>
  </n-popconfirm>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { NButton, NPopconfirm } from 'naive-ui'
  import type { CapsuleCurrentOperation, CapsuleState } from '@qiln/core/client'
  import { useCapsuleContext } from '../../composables/useCapsuleContext'

  const props = defineProps<{
    capsule: CapsuleState
    currentOperation: CapsuleCurrentOperation | null
  }>()

  const context = useCapsuleContext()
  const submitting = computed(() => context.pending(props.capsule.capsuleId) === 'destroy')
  const hint = computed(() => {
    const { capsuleId, lifecycleStatus, runtimeStatus } = props.capsule
    if (lifecycleStatus !== 'active' || runtimeStatus !== 'offline') {
      return 'Only an active, offline capsule can be destroyed.'
    }
    if (props.currentOperation !== null || context.pending(capsuleId) !== null) {
      return 'Destroy is unavailable during a capsule operation.'
    }
    if (context.refreshError.value !== null) {
      return 'Refresh capsule state before destroying it.'
    }
    return undefined
  })
  const available = computed(() => hint.value === undefined)
</script>

<style scoped>
  .destroy-confirmation {
    max-width: 320px;
  }
</style>
