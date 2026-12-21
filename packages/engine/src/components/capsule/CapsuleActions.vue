<template>
  <n-flex justify="flex-end" align="center" :size="6">
    <n-dropdown v-if="previews.length > 1" trigger="click" placement="bottom-end" :options="options">
      <n-button size="small" secondary :aria-label="`Choose a preview for capsule ${summary.capsule.name}`">
        <template #icon>
          <icon :path="mdiChevronDown" :size="14" aria-hidden="true" />
        </template>
        Open
      </n-button>
    </n-dropdown>
    <preview-link v-else-if="previews.length === 1" :preview="previews[0]" />
    <n-button tag="a" :href="href" size="small" ghost :aria-label="`View capsule ${summary.capsule.name}`">
      Details
    </n-button>
  </n-flex>
</template>

<script setup lang="ts">
  import { computed, h } from 'vue'
  import { NButton, NDropdown, NFlex, type DropdownOption } from 'naive-ui'
  import { mdiChevronDown } from '@mdi/js'
  import type { CapsuleSummary } from '@qiln/core/client'
  import { useCapsuleContext } from '../../composables/useCapsuleContext'
  import { openablePreviews } from '../../presentation'
  import { Icon } from '../Icon'
  import PreviewLink from './PreviewLink.vue'

  const props = defineProps<{
    summary: CapsuleSummary
    href: string
  }>()

  const { refreshError } = useCapsuleContext()
  const previews = computed(() => (refreshError.value === null ? openablePreviews(props.summary.previews) : []))
  const options = computed(() =>
    previews.value.map<DropdownOption>(preview => ({
      key: preview.id,
      label: () =>
        h(
          'a',
          {
            href: preview.previewUrl,
            target: '_blank',
            rel: 'noopener noreferrer',
            'aria-label': `Open ${preview.applicationName} in a new tab`,
          },
          preview.applicationName,
        ),
    })),
  )
</script>
