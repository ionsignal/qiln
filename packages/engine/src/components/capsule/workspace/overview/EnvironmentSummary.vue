<template>
  <n-card size="small" title="Environment">
    <workspace-fields :fields="fields" />
    <template #footer>
      <n-button size="small" secondary @click="emit('inspect')">Inspect environment</n-button>
    </template>
  </n-card>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { NButton, NCard } from 'naive-ui'
  import WorkspaceFields from '../WorkspaceFields.vue'

  const props = defineProps<{
    blueprint: string
  }>()

  const emit = defineEmits<{
    (event: 'inspect'): void
  }>()

  const fields = computed(() => [
    { label: 'Blueprint', value: props.blueprint },
    { label: 'Python', value: null },
    { label: 'PyTorch', value: null },
    { label: 'CUDA', value: null },
  ])
</script>
