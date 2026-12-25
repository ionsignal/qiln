<template>
  <div class="preview-page">
    <n-flex justify="space-between" align="center" :size="12" class="preview-header">
      <h1 class="page-title">{{ section.title }}</h1>
      <n-tag size="small" :bordered="false">Preview</n-tag>
    </n-flex>
    <n-empty size="huge" class="preview-content">
      <template #icon>
        <icon :path="section.icon" size="1em" aria-hidden="true" />
      </template>
      <n-flex vertical align="center" :size="8">
        <n-text strong class="preview-title">{{ section.title }}</n-text>
        <n-text>This section is in preview.</n-text>
        <n-text depth="3">{{ section.description }}</n-text>
      </n-flex>
      <template #extra>
        <n-button tag="a" :href="capsulesHref" size="small" secondary>
          <template #icon>
            <icon :path="mdiArrowLeft" :size="16" aria-hidden="true" />
          </template>
          Back to capsules
        </n-button>
      </template>
    </n-empty>
  </div>
</template>

<script setup lang="ts">
  import { NButton, NEmpty, NFlex, NTag, NText } from 'naive-ui'
  import { mdiArrowLeft } from '@mdi/js'
  import { Icon } from '@/components/Icon'
  import { useData } from '@/composables/useData'
  import { capsulesHref } from '@/composables/useQilnNavigation'
  import type { Data } from './+data'

  const section = useData<Data>()
</script>

<style scoped>
  .preview-page {
    max-width: 1440px;
    min-width: 0;
  }

  .preview-header {
    padding-bottom: 16px;
    border-bottom: 1px solid var(--qiln-surface-border-strong);
  }

  .page-title {
    margin: 0;
    font-size: 24px;
    font-weight: 600;
  }

  .preview-content {
    max-width: 360px;
    margin: clamp(48px, 14vh, 144px) auto;
    text-align: center;
  }

  .preview-title {
    font-size: 18px;
    font-weight: 600;
  }
</style>
