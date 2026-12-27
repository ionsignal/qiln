<template>
  <workspace-grid>
    <compute-summary :manifest="detail.manifest" />
    <application-summary :detail="detail" />
    <environment-summary :blueprint="detail.manifest.blueprint.name" @inspect="emit('navigate', 'environment')" />
    <version-summary :snapshots="snapshots" @open="emit('navigate', 'versions')" />
  </workspace-grid>
</template>

<script setup lang="ts">
  import WorkspaceGrid from '../WorkspaceGrid.vue'
  import ApplicationSummary from './ApplicationSummary.vue'
  import ComputeSummary from './ComputeSummary.vue'
  import EnvironmentSummary from './EnvironmentSummary.vue'
  import VersionSummary from './VersionSummary.vue'
  import type { CapsuleDetail, CapsuleSnapshotSummary } from '@qiln/core/client'

  defineProps<{
    detail: CapsuleDetail
    snapshots: CapsuleSnapshotSummary[]
  }>()

  const emit = defineEmits<{
    (event: 'navigate', tab: string): void
  }>()
</script>
