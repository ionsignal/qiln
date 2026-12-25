<template>
  <n-flex vertical :size="12">
    <capsule-timeline
      v-if="timelineOperation !== null"
      :key="timelineOperation.id"
      :operation="timelineOperation" />
    <n-text v-if="previewNotice !== null" depth="3">{{ previewNotice }}</n-text>
  </n-flex>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { NFlex, NText } from 'naive-ui'
  import type { CapsuleSummary } from '@qiln/core/client'
  import { openablePreviews, previewDescriptions } from '../../presentation'
  import CapsuleTimeline from './CapsuleTimeline.vue'

  const props = defineProps<{
    summary: CapsuleSummary
  }>()

  const timelineOperation = computed(() => props.summary.operation ?? props.summary.outcome)
  const previewNotice = computed(() => {
    const { capsule, operation, previews } = props.summary
    if (operation !== null || capsule.runtimeStatus !== 'online' || openablePreviews(previews).length > 0) {
      return null
    }
    const preview =
      previews.find(preview => preview.status === 'cleanup_required') ??
      previews.find(preview => preview.status === 'degraded') ??
      previews[0]
    if (!preview) {
      return 'No preview records for this capsule.'
    }
    const { applicationName, status } = preview
    return `${applicationName}: ${status === 'active' ? 'Verified, but no link is available.' : previewDescriptions[status]}`
  })
</script>
