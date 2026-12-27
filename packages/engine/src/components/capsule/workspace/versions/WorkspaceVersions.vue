<template>
  <n-flex vertical :size="12">
    <n-text>
      Each version is a snapshot of the capsule's versioned volumes. Unversioned storage and external bind mount
      contents are not included.
    </n-text>
    <capsule-snapshots :capsule="detail.capsule" :current-operation="detail.operation" :snapshots="snapshots" />
  </n-flex>
</template>

<script setup lang="ts">
  import { NFlex, NText } from 'naive-ui'
  import type { CapsuleDetail, CapsuleSnapshotSummary } from '@qiln/core/client'
  import CapsuleSnapshots from '../../CapsuleSnapshots.vue'

  defineProps<{
    detail: CapsuleDetail
    snapshots: CapsuleSnapshotSummary[]
  }>()
</script>
