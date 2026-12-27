<template>
  <n-flex inline align="center" :size="7" :wrap="false">
    <n-spin v-if="summary.operation !== null && !stale" :size="12" />
    <status-dot v-else :tone="headline.tone" />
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
  import StatusDot from './StatusDot.vue'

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
</style>
