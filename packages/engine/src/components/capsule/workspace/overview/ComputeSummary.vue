<template>
  <n-card size="small" title="Compute">
    <workspace-fields :fields="fields" />
    <template #footer>
      <n-text depth="3">Configured limits, not live allocation or utilization.</n-text>
    </template>
  </n-card>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { NCard, NText } from 'naive-ui'
  import type { CapsuleDetail } from '@qiln/core/client'
  import WorkspaceFields from '../WorkspaceFields.vue'

  const props = defineProps<{
    manifest: CapsuleDetail['manifest']
  }>()

  const fields = computed(() => {
    const { gpu, cpu, memory } = props.manifest
    return [
      { label: 'GPU', value: gpu.configured ? `${gpu.deviceCount} requested` : 'None' },
      { label: 'VRAM', value: null },
      { label: 'CPU limit', value: cpu },
      { label: 'Memory limit', value: memory },
    ]
  })
</script>
