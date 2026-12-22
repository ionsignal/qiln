<template>
  <n-flex inline align="center" :size="7" :wrap="false">
    <n-spin v-if="summary.operation !== null && !stale" :size="12" />
    <span v-else class="status-dot" :data-tone="headline.tone" aria-hidden="true" />
    <n-text>{{ headline.label }}</n-text>
    <n-text v-if="elapsed !== null" depth="3" class="elapsed">{{ elapsed }}</n-text>
  </n-flex>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { NFlex, NSpin, NText } from 'naive-ui'
  import type { CapsuleSummary } from '@qiln/core/client'
  import { useCapsuleContext } from '../../composables/useCapsuleContext'
  import { useClock } from '../../composables/useClock'
  import { capsuleHeadline, formatElapsed } from '../../presentation'

  const props = defineProps<{
    summary: CapsuleSummary
  }>()

  const { stale } = useCapsuleContext()
  const now = useClock(() => props.summary.operation !== null && !stale.value)
  const headline = computed(() => capsuleHeadline(props.summary))
  const elapsed = computed(() => {
    const { operation } = props.summary
    return operation === null || now.value === null ? null : formatElapsed(now.value - Date.parse(operation.acceptedAt))
  })
</script>

<style scoped>
  .elapsed {
    font-variant-numeric: tabular-nums;
  }

  .status-dot {
    width: 6px;
    height: 6px;
    flex-shrink: 0;
    border-radius: 50%;
    background-color: currentColor;
    opacity: 0.45;
  }

  .status-dot[data-tone='success'] {
    background-color: var(--qiln-telemetry-healthy);
    opacity: 1;
  }

  .status-dot[data-tone='info'] {
    background-color: var(--qiln-telemetry-cool);
    opacity: 1;
  }

  .status-dot[data-tone='warning'] {
    background-color: var(--qiln-telemetry-elevated);
    opacity: 1;
  }

  .status-dot[data-tone='error'] {
    background-color: var(--qiln-telemetry-critical);
    opacity: 1;
  }
</style>
