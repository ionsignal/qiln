<template>
  <n-card size="small" title="Recent versions">
    <n-empty v-if="recent.length === 0" size="small" description="No versions saved yet." />
    <n-flex v-else vertical :size="8">
      <n-flex v-for="(snapshot, index) in recent" :key="snapshot.id" justify="space-between" :size="12">
        <n-text>{{ formatTimestamp(snapshot.createdAt) }}</n-text>
        <n-text v-if="index === 0" depth="3">Latest</n-text>
      </n-flex>
    </n-flex>
    <template #footer>
      <n-flex :size="8">
        <n-button size="small" secondary @click="emit('open')">Save version</n-button>
        <n-button size="small" quaternary @click="emit('open')">View history</n-button>
      </n-flex>
    </template>
  </n-card>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { NButton, NCard, NEmpty, NFlex, NText } from 'naive-ui'
  import { formatTimestamp } from '../../../../presentation'
  import type { CapsuleSnapshotSummary } from '@qiln/core/client'

  const props = defineProps<{
    snapshots: CapsuleSnapshotSummary[]
  }>()

  const emit = defineEmits<{
    (event: 'open'): void
  }>()

  const recent = computed(() =>
    props.snapshots.toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 3),
  )
</script>
