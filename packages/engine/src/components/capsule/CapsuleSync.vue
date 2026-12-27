<template>
  <teleport v-if="isMounted" :to="controlsTo" :disabled="!controlsTo">
    <n-flex align="center" :size="8">
      <status-dot :tone="state.tone" :pulse="state.tone === 'success'" />
      <n-text role="status" aria-live="polite">{{ state.label }}</n-text>
      <n-button size="tiny" quaternary :loading="refreshing" @click="retry">
        <template #icon>
          <icon :path="mdiRefresh" :size="14" aria-hidden="true" />
        </template>
        Refresh
      </n-button>
    </n-flex>
  </teleport>
  <n-alert v-if="refreshError !== null" type="warning" title="Displayed state may be out of date">
    Qiln could not refresh capsule state. Runtime actions and preview links are unavailable until state is
    refreshed. An accepted operation is not undone by a refresh failure.
  </n-alert>
</template>

<script setup lang="ts">
  import { computed, onMounted, ref } from 'vue'
  import { NAlert, NButton, NFlex, NText, useMessage } from 'naive-ui'
  import { mdiRefresh } from '@mdi/js'
  import { useCapsuleContext } from '../../composables/useCapsuleContext'
  import { streamStates, type StatePresentation } from '../../presentation'
  import { Icon } from '../Icon'
  import StatusDot from './StatusDot.vue'

  defineProps<{
    controlsTo?: string
  }>()

  const { refresh, refreshing, refreshError, stream } = useCapsuleContext()
  const message = useMessage()
  const isMounted = ref(false)
  const state = computed<StatePresentation>(() => {
    if (refreshError.value !== null) {
      return { label: 'State may be outdated', tone: 'warning' }
    }
    return streamStates[stream.value]
  })

  onMounted(() => {
    isMounted.value = true
  })

  async function retry(): Promise<void> {
    try {
      await refresh()
    } catch {
      message.error('Capsule state could not be refreshed. Please try again.')
    }
  }
</script>
