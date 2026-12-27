<template>
  <n-flex
    justify="end"
    :size="8"
    :wrap="false"
    role="group"
    :aria-label="`Actions for capsule ${summary.capsule.name}`">
    <capsule-controls
      compact
      :capsule="summary.capsule"
      :current-operation="summary.operation"
      @start="emit('start')" />
    <n-button-group size="small">
      <n-dropdown
        v-if="previews.length > 1"
        trigger="click"
        placement="bottom-end"
        :options="options"
        @select="open">
        <n-button :aria-label="`Open a preview for capsule ${summary.capsule.name}`">
          <template #icon>
            <icon :path="mdiChevronDown" :size="14" aria-hidden="true" />
          </template>
          Open
        </n-button>
      </n-dropdown>
      <preview-link v-else-if="previews.length === 1" :preview="previews[0]" />
      <n-button tag="a" :href="href" :aria-label="`Open workspace for capsule ${summary.capsule.name}`">
        Workspace
      </n-button>
    </n-button-group>
  </n-flex>
</template>

<script setup lang="ts">
  import { NButton, NButtonGroup, NDropdown, NFlex } from 'naive-ui'
  import { mdiChevronDown } from '@mdi/js'
  import { usePreviewLauncher } from '../../composables/usePreviewLauncher'
  import { Icon } from '../Icon'
  import CapsuleControls from './CapsuleControls.vue'
  import PreviewLink from './PreviewLink.vue'
  import type { CapsuleSummary } from '@qiln/core/client'

  const props = defineProps<{
    summary: CapsuleSummary
    href: string
  }>()

  const emit = defineEmits<{
    (event: 'start'): void
  }>()

  const { previews, options, open } = usePreviewLauncher(() => props.summary)
</script>
