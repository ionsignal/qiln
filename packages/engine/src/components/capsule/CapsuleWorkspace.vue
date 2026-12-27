<template>
  <n-flex vertical :size="16">
    <workspace-header :detail="detail" @navigate="tab = $event" />
    <workspace-actions :detail="detail" />
    <capsule-sync :controls-to="syncControlsTo" />
    <capsule-timeline v-if="tracedOperation !== null" :key="tracedOperation.id" :operation="tracedOperation" />
    <n-tabs v-model:value="tab" type="line">
      <n-tab-pane name="overview" tab="Overview" :tab-props="tabProps">
        <workspace-overview :detail="detail" :snapshots="snapshots" @navigate="tab = $event" />
      </n-tab-pane>
      <n-tab-pane name="environment" tab="Environment" :tab-props="tabProps">
        <workspace-environment :detail="detail" />
      </n-tab-pane>
      <n-tab-pane name="assets" tab="Assets" :tab-props="tabProps">
        <workspace-assets :boundaries="detail.manifest.storageBoundaries" />
      </n-tab-pane>
      <n-tab-pane name="versions" tab="Versions" display-directive="show:lazy" :tab-props="tabProps">
        <workspace-versions :detail="detail" :snapshots="snapshots" />
      </n-tab-pane>
      <n-tab-pane name="runs" tab="Runs" :tab-props="tabProps">
        <workspace-runs />
      </n-tab-pane>
      <n-tab-pane name="settings" tab="Settings" :tab-props="tabProps">
        <workspace-settings :detail="detail" :ssh-access="sshAccess" />
      </n-tab-pane>
    </n-tabs>
  </n-flex>
</template>

<script setup lang="ts">
  import { ref, type HTMLAttributes } from 'vue'
  import { NFlex, NTabPane, NTabs } from 'naive-ui'
  import type { CapsuleDetail, CapsuleSnapshotSummary, SshCapsuleAccessSummary } from '@qiln/core/client'
  import { useTracedOperation } from '../../composables/useOperationDetail'
  import CapsuleSync from './CapsuleSync.vue'
  import CapsuleTimeline from './CapsuleTimeline.vue'
  import WorkspaceActions from './workspace/WorkspaceActions.vue'
  import WorkspaceHeader from './workspace/WorkspaceHeader.vue'
  import WorkspaceOverview from './workspace/overview/WorkspaceOverview.vue'
  import WorkspaceEnvironment from './workspace/environment/WorkspaceEnvironment.vue'
  import WorkspaceAssets from './workspace/assets/WorkspaceAssets.vue'
  import WorkspaceVersions from './workspace/versions/WorkspaceVersions.vue'
  import WorkspaceRuns from './workspace/runs/WorkspaceRuns.vue'
  import WorkspaceSettings from './workspace/settings/WorkspaceSettings.vue'

  const props = defineProps<{
    detail: CapsuleDetail
    snapshots: CapsuleSnapshotSummary[]
    sshAccess: SshCapsuleAccessSummary | 'uninitialized' | 'unavailable'
    syncControlsTo?: string
  }>()

  const tab = ref('overview')
  const tracedOperation = useTracedOperation(() => props.detail)
  const tabProps: HTMLAttributes = {
    role: 'button',
    tabindex: 0,
    onKeydown: event => {
      if (event.key === 'Enter' && event.currentTarget instanceof HTMLElement) {
        event.currentTarget.click()
      }
    },
  }
</script>
