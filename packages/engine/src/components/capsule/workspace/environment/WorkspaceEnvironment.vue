<template>
  <n-flex vertical :size="16">
    <workspace-grid>
      <n-card size="small" title="Environment">
        <workspace-fields :fields="fields" />
      </n-card>
      <compute-summary :manifest="detail.manifest" />
    </workspace-grid>
    <n-text depth="3">
      Recorded runtime state and pinned configuration do not prove application, GPU, or storage health. GPU
      declarations do not prove allocation, exclusivity, or availability.
    </n-text>
  </n-flex>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { NCard, NFlex, NText } from 'naive-ui'
  import type { CapsuleDetail } from '@qiln/core/client'
  import {
    formatTimestamp,
    lifecycleStates,
    operationLabels,
    operationStates,
    runtimeState,
  } from '../../../../presentation'
  import WorkspaceFields from '../WorkspaceFields.vue'
  import WorkspaceGrid from '../WorkspaceGrid.vue'
  import ComputeSummary from '../overview/ComputeSummary.vue'

  const props = defineProps<{
    detail: CapsuleDetail
  }>()

  const operation = computed(() => {
    const { outcome } = props.detail
    if (!outcome) {
      return 'None recorded'
    }
    const { type, status, completedAt, failedAt, acceptedAt } = outcome
    const endedAt = formatTimestamp(completedAt ?? failedAt ?? acceptedAt)
    return `${operationLabels[type]} · ${operationStates[status].label} · ${endedAt}`
  })
  const fields = computed(() => {
    const { capsule, manifest, outcome } = props.detail
    const failure = outcome?.failure
    return [
      { label: 'Blueprint', value: manifest.blueprint.name },
      { label: 'Declared applications', value: manifest.applicationCount },
      { label: 'Lifecycle', value: lifecycleStates[capsule.lifecycleStatus].label },
      { label: 'Runtime', value: runtimeState(capsule).label },
      { label: 'Recorded runtime IP', value: capsule.runtimeIp },
      { label: 'Last operation', value: operation.value },
      ...(failure ? [{ label: 'Failure', value: `${failure.message} (${failure.code})` }] : []),
    ]
  })
</script>
