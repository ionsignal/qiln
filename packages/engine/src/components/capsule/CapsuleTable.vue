<template>
  <n-data-table
    class="capsule-table"
    size="medium"
    :columns="columns"
    :data="capsules"
    :row-key="rowKey"
    :expanded-row-keys="expandedId === null ? [] : [expandedId]"
    :render-expand-icon="renderExpandIcon"
    :bordered="true"
    :single-line="true"
    @update:expanded-row-keys="expandLatest">
    <template #empty>
      <n-empty :description="emptyDescription" />
    </template>
  </n-data-table>
</template>

<script setup lang="ts">
  import { h } from 'vue'
  import { NButton, NDataTable, NEmpty, NText, type DataTableColumns } from 'naive-ui'
  import { mdiChevronDown, mdiChevronRight } from '@mdi/js'
  import type { CapsuleSummary } from '@qiln/core/client'
  import { previewSummary } from '../../presentation'
  import { Icon } from '../Icon'
  import CapsuleActions from './CapsuleActions.vue'
  import CapsulePeek from './CapsulePeek.vue'
  import CapsuleStatus from './CapsuleStatus.vue'

  const props = defineProps<{
    capsules: CapsuleSummary[]
    detailHref: (capsuleId: string) => string
    emptyDescription: string
  }>()

  const expandedId = defineModel<string | null>('expandedId', { required: true })

  const columns: DataTableColumns<CapsuleSummary> = [
    {
      type: 'expand',
      width: 40,
      renderExpand: summary => h(CapsulePeek, { key: summary.capsule.capsuleId, summary }),
    },
    {
      title: 'Capsule',
      key: 'identity',
      render: ({ capsule }) => h(NText, { strong: true, class: 'capsule-name' }, () => capsule.name),
    },
    {
      title: 'Status',
      key: 'status',
      render: summary => h(CapsuleStatus, { key: summary.capsule.capsuleId, summary }),
    },
    {
      title: 'Preview',
      key: 'previews',
      render: summary => {
        const state = previewSummary(summary.previews)
        return h(
          NText,
          {
            depth: state.tone === 'default' ? 3 : undefined,
            type: state.tone === 'warning' || state.tone === 'error' ? state.tone : 'default',
          },
          () => state.label,
        )
      },
    },
    {
      title: 'Actions',
      key: 'actions',
      align: 'right',
      render: summary => h(CapsuleActions, { summary, href: props.detailHref(summary.capsule.capsuleId) }),
    },
  ]

  function rowKey(summary: CapsuleSummary): string {
    return summary.capsule.capsuleId
  }

  function expandLatest(keys: Array<string | number>): void {
    const latestKey = keys.at(-1)
    expandedId.value = latestKey === undefined ? null : String(latestKey)
  }

  function renderExpandIcon({ expanded }: { expanded: boolean }) {
    return h(
      NButton,
      {
        size: 'tiny',
        quaternary: true,
        class: 'capsule-expand',
        'aria-label': expanded ? 'Close capsule peek' : 'Open capsule peek',
        'aria-expanded': expanded,
        onMousedown: (event: MouseEvent) => event.stopPropagation(),
      },
      {
        icon: () =>
          h(Icon, {
            path: expanded ? mdiChevronDown : mdiChevronRight,
            size: 16,
            'aria-hidden': true,
          }),
      },
    )
  }
</script>

<style scoped>
  .capsule-table {
    min-width: 0;
  }

  .capsule-table :deep(.n-data-table-expand-trigger) {
    width: 24px;
    height: 24px;
    vertical-align: middle;
  }

  .capsule-table :deep(.capsule-expand) {
    width: 24px;
    height: 24px;
    padding: 0;
  }

  .capsule-table :deep(.capsule-name) {
    overflow-wrap: anywhere;
  }
</style>
