<template>
  <n-flex :size="8" role="group" aria-label="Workspace actions">
    <n-dropdown
      v-if="previews.length > 1"
      trigger="click"
      placement="bottom-start"
      :options="options"
      @select="open">
      <n-button v-bind="launchButton" icon-placement="right">
        Open application
        <template #icon>
          <icon :path="mdiChevronDown" :size="16" aria-hidden="true" />
        </template>
      </n-button>
    </n-dropdown>
    <preview-link v-else-if="previews.length === 1" v-bind="launchButton" :preview="previews[0]">
      Open {{ previews[0].applicationName }}
    </preview-link>
    <n-button v-else v-bind="launchButton" disabled title="No application is ready to open.">
      Open application
    </n-button>
    <n-button
      v-for="action in upcomingActions"
      :key="action.label"
      size="small"
      secondary
      disabled
      title="Not available yet.">
      <template #icon>
        <icon :path="action.icon" :size="16" aria-hidden="true" />
      </template>
      {{ action.label }}
    </n-button>
  </n-flex>
</template>

<script setup lang="ts">
  import { NButton, NDropdown, NFlex } from 'naive-ui'
  import { mdiChevronDown, mdiCodeTags, mdiConsoleLine, mdiRobotOutline } from '@mdi/js'
  import type { CapsuleDetail } from '@qiln/core/client'
  import { usePreviewLauncher } from '../../../composables/usePreviewLauncher'
  import { Icon } from '../../Icon'
  import PreviewLink from '../PreviewLink.vue'

  const props = defineProps<{
    detail: CapsuleDetail
  }>()

  const launchButton = { size: 'small', type: 'primary', color: '#cccccc', strong: true } as const
  const upcomingActions = [
    { label: 'Connect IDE', icon: mdiCodeTags },
    { label: 'Terminal', icon: mdiConsoleLine },
    { label: 'Run Agent', icon: mdiRobotOutline },
  ]
  const { previews, options, open } = usePreviewLauncher(() => props.detail)
</script>
