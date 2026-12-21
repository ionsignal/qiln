<template>
  <n-button
    v-if="url !== null"
    tag="a"
    :href="url"
    target="_blank"
    rel="noopener noreferrer"
    secondary
    size="small"
    :aria-label="`Open ${preview.applicationName} in a new tab`">
    <template #icon>
      <icon :path="mdiOpenInNew" :size="14" aria-hidden="true" />
    </template>
    Open
  </n-button>
  <n-text v-else-if="preview.status === 'active'" depth="3">Link unavailable</n-text>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { NButton, NText } from 'naive-ui'
  import { mdiOpenInNew } from '@mdi/js'
  import type { CapsulePreview } from '@qiln/core/client'
  import { useCapsuleContext } from '../../composables/useCapsuleContext'
  import { Icon } from '../Icon'

  const props = defineProps<{
    preview: CapsulePreview
  }>()

  const { refreshError } = useCapsuleContext()
  const url = computed(() => (refreshError.value === null ? props.preview.previewUrl : null))
</script>
