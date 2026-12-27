<template>
  <n-card size="small" title="Applications">
    <template v-if="detail.previews.length > 1" #header-extra>
      <n-text depth="3">{{ previewSummary(detail.previews).label }}</n-text>
    </template>
    <n-empty v-if="detail.previews.length === 0" size="small" description="No applications in this capsule." />
    <n-flex v-else vertical :size="8">
      <n-flex
        v-for="preview in detail.previews"
        :key="preview.id"
        justify="space-between"
        align="center"
        :size="12"
        :wrap="false"
        class="application">
        <n-flex align="center" :size="8">
          <status-dot :tone="previewStates[preview.status].tone" />
          <n-text>{{ preview.applicationName }}</n-text>
          <n-text depth="3" :title="describe(preview)">{{ previewStates[preview.status].label }}</n-text>
        </n-flex>
        <preview-link v-if="launchable.some(({ id }) => id === preview.id)" :preview="preview" />
      </n-flex>
    </n-flex>
  </n-card>
</template>

<script setup lang="ts">
  import { NCard, NEmpty, NFlex, NText } from 'naive-ui'
  import type { CapsuleDetail, CapsulePreview } from '@qiln/core/client'
  import { usePreviewLauncher } from '../../../../composables/usePreviewLauncher'
  import { formatTimestamp, previewDescriptions, previewStates, previewSummary } from '../../../../presentation'
  import PreviewLink from '../../PreviewLink.vue'
  import StatusDot from '../../StatusDot.vue'

  const props = defineProps<{
    detail: CapsuleDetail
  }>()

  const { previews: launchable } = usePreviewLauncher(() => props.detail)
  function describe({ status, verifiedAt }: CapsulePreview): string {
    const description = previewDescriptions[status]
    return verifiedAt === null ? description : `${description} Last verified ${formatTimestamp(verifiedAt)}.`
  }
</script>

<style scoped>
  .application {
    min-height: 28px;
  }
</style>
