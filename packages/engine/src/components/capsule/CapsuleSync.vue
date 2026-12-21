<template>
  <n-flex vertical :size="10">
    <n-flex align="center" :size="8">
      <span class="sync-dot" :data-tone="state.tone" aria-hidden="true" />
      <n-text depth="3" role="status" aria-live="polite">{{ state.label }}</n-text>
      <n-button size="tiny" quaternary :loading="refreshing" @click="retry">
        <template #icon>
          <icon :path="mdiRefresh" :size="14" aria-hidden="true" />
        </template>
        Refresh
      </n-button>
    </n-flex>
    <n-alert v-if="refreshError !== null" type="warning" title="Displayed state may be out of date">
      Qiln could not refresh capsule state. Runtime actions and preview links are unavailable until state is
      refreshed. An accepted operation is not undone by a refresh failure.
    </n-alert>
  </n-flex>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { NAlert, NButton, NFlex, NText, useMessage } from 'naive-ui'
  import { mdiRefresh } from '@mdi/js'
  import { useCapsuleContext } from '../../composables/useCapsuleContext'
  import { streamStates } from '../../presentation'
  import { Icon } from '../Icon'

  const message = useMessage()
  const { refresh, refreshing, refreshError, stream } = useCapsuleContext()
  const state = computed(() => streamStates[stream.value])

  async function retry(): Promise<void> {
    try {
      await refresh()
    } catch {
      message.error('Capsule state could not be refreshed. Please try again.')
    }
  }
</script>

<style scoped>
  .sync-dot {
    width: 6px;
    height: 6px;
    flex-shrink: 0;
    border-radius: 50%;
    background-color: currentColor;
    opacity: 0.45;
  }

  .sync-dot[data-tone='success'] {
    background-color: var(--qiln-telemetry-healthy);
    opacity: 1;
  }

  .sync-dot[data-tone='warning'] {
    background-color: var(--qiln-telemetry-elevated);
    opacity: 1;
  }

  .sync-dot[data-tone='error'] {
    background-color: var(--qiln-telemetry-critical);
    opacity: 1;
  }
</style>
