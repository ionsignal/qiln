<template>
  <n-flex vertical :size="12" class="capsule-timeline">
    <n-flex justify="space-between" align="center" :size="12">
      <n-text strong :type="headline.tone" role="status">{{ headline.label }}</n-text>
      <n-text depth="3" class="elapsed">{{ elapsed }}</n-text>
    </n-flex>
    <n-text v-if="stale" depth="3">Live updates interrupted. Showing the last known state.</n-text>
    <template v-if="detail === null">
      <n-text v-if="readFailed" depth="3">Steps could not be loaded. Refresh to try again.</n-text>
      <n-skeleton v-else text :repeat="3" />
    </template>
    <n-timeline v-else>
      <n-timeline-item v-for="step in steps" :key="step.key" :type="step.state.tone" :content="step.description">
        <template #icon>
          <n-spin v-if="step.running && !stale" :size="14" :aria-label="step.state.label" />
          <icon v-else :path="step.state.icon" :size="14" role="img" :aria-label="step.state.label" />
        </template>
        <template #header>
          <n-flex justify="space-between" :size="12" :wrap="false">
            <span>{{ step.label }}</span>
            <n-text depth="3" class="elapsed">{{ step.duration }}</n-text>
          </n-flex>
        </template>
      </n-timeline-item>
    </n-timeline>
    <n-alert v-if="current.failure !== null" type="error" :title="current.failure.message">
      {{ current.failure.guidance }}
    </n-alert>
  </n-flex>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { NAlert, NFlex, NSkeleton, NSpin, NText, NTimeline, NTimelineItem } from 'naive-ui'
  import { isNonterminalOperationStatus, type CapsuleOperationSummary } from '@qiln/core/client'
  import { useCapsuleContext } from '../../composables/useCapsuleContext'
  import { useClock } from '../../composables/useClock'
  import { useOperationDetail } from '../../composables/useOperationDetail'
  import { formatElapsed, operationHeadline, timelineSteps } from '../../presentation'
  import { Icon } from '../Icon'

  const props = defineProps<{
    operation: CapsuleOperationSummary
  }>()

  const { stale } = useCapsuleContext()
  const { detail, clockOffset, readFailed } = useOperationDetail(() => props.operation)
  const current = computed(() => detail.value ?? props.operation)
  const now = useClock(() => isNonterminalOperationStatus(current.value.status) && !stale.value)
  const serverNow = computed(() => (now.value === null ? null : now.value - clockOffset.value))
  const headline = computed(() => operationHeadline(current.value))
  const steps = computed(() => (detail.value === null ? [] : timelineSteps(detail.value, serverNow.value)))
  const elapsed = computed(() => {
    const { acceptedAt, completedAt, failedAt } = current.value
    const endedAt = completedAt ?? failedAt
    const end = endedAt === null ? serverNow.value : Date.parse(endedAt)
    return end === null ? '' : formatElapsed(end - Date.parse(acceptedAt))
  })
</script>

<style scoped>
  .capsule-timeline {
    max-width: 520px;
    min-width: 0;
  }

  .elapsed {
    font-variant-numeric: tabular-nums;
  }

  .capsule-timeline :deep(.n-timeline-item .n-timeline-item-content .n-timeline-item-content__title) {
    margin: 0;
    font-weight: 400;
  }

  .capsule-timeline :deep(.n-timeline-item .n-timeline-item-content .n-timeline-item-content__meta) {
    margin: 0 0 10px;
  }

  .capsule-timeline :deep(.n-timeline-item:last-child .n-timeline-item-content .n-timeline-item-content__meta) {
    margin-bottom: 0;
  }
</style>
