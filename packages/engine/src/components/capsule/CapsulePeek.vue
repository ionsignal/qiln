<template>
  <n-flex vertical :size="16" class="capsule-peek">
    <capsule-timeline v-if="tracedOperation !== null" :key="tracedOperation.id" :operation="tracedOperation" />
    <div v-if="atRest" class="peek-details">
      <section class="peek-runtime" aria-label="Capsule runtime and activity">
        <n-descriptions
          :column="1"
          separator="&nbsp;"
          label-placement="left"
          size="small"
          :label-style="labelStyle"
          :content-style="contentStyle">
          <n-descriptions-item>
            <template #label>
              <n-tag size="small" bordered>Runtime</n-tag>
            </template>
            <n-text>{{ runtimeState(summary.capsule).label }}</n-text>
          </n-descriptions-item>
          <n-descriptions-item>
            <template #label>
              <n-tag size="small" bordered>IP Address</n-tag>
            </template>
            <n-text v-if="summary.capsule.runtimeIp !== null" code>{{ summary.capsule.runtimeIp }}</n-text>
            <n-text v-else depth="3">None</n-text>
          </n-descriptions-item>
          <n-descriptions-item>
            <template #label>
              <n-tag size="small" bordered>Last operation</n-tag>
            </template>
            <n-text v-if="summary.outcome === null" depth="3">None</n-text>
            <n-flex v-else vertical :size="4">
              <n-text>{{ operationHeadline(summary.outcome).label }}</n-text>
              <n-text v-if="summary.outcome.failure !== null" depth="3">{{ summary.outcome.failure.message }}</n-text>
            </n-flex>
          </n-descriptions-item>
        </n-descriptions>
      </section>
      <section class="peek-applications" aria-label="Capsule applications">
        <n-text v-if="summary.previews.length === 0" depth="3">No preview records for this capsule.</n-text>
        <n-flex v-else vertical :size="12" role="list">
          <n-flex
            v-for="preview in summary.previews"
            :key="preview.id"
            justify="space-between"
            align="center"
            :size="12"
            role="listitem">
            <n-flex vertical align="flex-start" :size="4">
              <n-text>{{ preview.applicationName }}</n-text>
              <n-tag size="small" :bordered="false" :type="previewStates[preview.status].tone">
                {{ previewStates[preview.status].label }}
              </n-tag>
            </n-flex>
            <preview-link :preview="preview" />
          </n-flex>
        </n-flex>
      </section>
      <section class="peek-controls" aria-label="Capsule controls">
        <capsule-controls :capsule="summary.capsule" :current-operation="summary.operation" />
      </section>
    </div>
  </n-flex>
</template>

<script setup lang="ts">
  import { computed, type CSSProperties } from 'vue'
  import { NDescriptions, NDescriptionsItem, NFlex, NTag, NText } from 'naive-ui'
  import type { CapsuleSummary } from '@qiln/core/client'
  import { useTracedOperation } from '../../composables/useOperationDetail'
  import { operationHeadline, previewStates, runtimeState } from '../../presentation'
  import CapsuleControls from './CapsuleControls.vue'
  import CapsuleTimeline from './CapsuleTimeline.vue'
  import PreviewLink from './PreviewLink.vue'

  const props = defineProps<{
    summary: CapsuleSummary
  }>()

  const tracedOperation = useTracedOperation(() => props.summary)
  const atRest = computed(() => props.summary.operation === null && props.summary.capsule.lifecycleStatus === 'active')
  const labelStyle: CSSProperties = {
    display: 'inline-block',
    boxSizing: 'border-box',
    width: '112px',
    marginRight: '12px',
    textAlign: 'left',
    verticalAlign: 'top',
  }
  const contentStyle: CSSProperties = {
    display: 'inline-block',
    boxSizing: 'border-box',
    width: 'calc(100% - 124px)',
    verticalAlign: 'top',
    overflowWrap: 'anywhere',
  }
</script>

<style scoped>
  .capsule-peek {
    min-width: 0;
    box-sizing: border-box;
    padding-inline-start: 40px;
  }

  .peek-details {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    min-width: 0;
  }

  .peek-runtime,
  .peek-applications,
  .peek-controls {
    min-width: 0;
  }

  @media (min-width: 1100px) {
    .peek-details {
      grid-template-columns: minmax(0, 1.1fr) minmax(0, 1.6fr) minmax(0, 0.3fr);
      gap: 24px;
    }
  }
</style>
