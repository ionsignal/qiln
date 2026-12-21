<template>
  <n-data-table
    class="capsule-table"
    size="medium"
    :columns="columns"
    :data="capsules"
    :row-key="rowKey"
    :expanded-row-keys="expandedCapsuleIds"
    :render-expand-icon="renderExpandIcon"
    :bordered="true"
    :single-line="true"
    @update:expanded-row-keys="updateExpandedCapsuleIds">
    <template #empty>
      <n-empty :description="emptyDescription" />
    </template>
  </n-data-table>
</template>

<script setup lang="ts">
  import { h, ref, watch } from 'vue'
  import { NButton, NDataTable, NEmpty, NFlex, NTag, NText, type DataTableColumns } from 'naive-ui'
  import { mdiChevronDown, mdiChevronRight } from '@mdi/js'
  import type { CapsuleSummary } from '@qiln/core/client'
  import { activity, lifecycleException, previewSummary, runtimeState } from '../../presentation'
  import { Icon } from '../Icon'
  import CapsuleActions from './CapsuleActions.vue'
  import CapsulePeek from './CapsulePeek.vue'

  const props = defineProps<{
    capsules: CapsuleSummary[]
    detailHref: (capsuleId: string) => string
    emptyDescription: string
  }>()

  const expandedCapsuleIds = ref<string[]>([])
  const columns: DataTableColumns<CapsuleSummary> = [
    {
      type: 'expand',
      width: 40,
      renderExpand: summary => h(CapsulePeek, { key: summary.capsule.capsuleId, summary }),
    },
    {
      title: 'Capsule',
      key: 'identity',
      render: ({ capsule }) => {
        const exception = lifecycleException(capsule)
        return h(NFlex, { align: 'center', size: 6 }, () => [
          h(NText, { strong: true, class: 'capsule-name' }, () => capsule.name),
          exception &&
            h(
              NTag,
              { size: 'small', bordered: false, type: exception.tone, 'aria-label': `Capsule: ${exception.label}` },
              () => exception.label,
            ),
        ])
      },
    },
    {
      title: 'Runtime',
      key: 'runtime',
      render: ({ capsule }) => {
        const state = runtimeState(capsule)
        return h(NFlex, { inline: true, align: 'center', size: 7, wrap: false }, () => [
          h('span', { class: 'runtime-dot', 'data-tone': state.tone, 'aria-hidden': true }),
          h(NText, null, () => state.label),
        ])
      },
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
      title: 'Activity',
      key: 'operation',
      render: summary => {
        const current = activity(summary)
        if (current === null) {
          return h(NText, { depth: 3, 'aria-label': 'No recorded operation' }, () => '—')
        }
        return h(NFlex, { vertical: true, size: 2 }, () => [
          h(NText, null, () => current.label),
          h(NText, current.state.tone === 'error' ? { type: 'error' } : { depth: 3 }, () => current.state.label),
        ])
      },
    },
    {
      title: 'Actions',
      key: 'actions',
      align: 'right',
      render: summary => h(CapsuleActions, { summary, href: props.detailHref(summary.capsule.capsuleId) }),
    },
  ]

  watch(
    () => props.capsules,
    capsules => {
      const visibleIds = new Set(capsules.map(summary => summary.capsule.capsuleId))
      expandedCapsuleIds.value = expandedCapsuleIds.value.filter(id => visibleIds.has(id))
    },
  )

  function rowKey(summary: CapsuleSummary): string {
    return summary.capsule.capsuleId
  }

  function updateExpandedCapsuleIds(keys: Array<string | number>): void {
    const latestKey = keys[keys.length - 1]
    expandedCapsuleIds.value = latestKey === undefined ? [] : [String(latestKey)]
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

  .capsule-table :deep(.runtime-dot) {
    width: 6px;
    height: 6px;
    flex-shrink: 0;
    border-radius: 50%;
    background-color: currentColor;
    opacity: 0.45;
  }

  .capsule-table :deep(.runtime-dot[data-tone='success']) {
    background-color: var(--qiln-telemetry-healthy);
    opacity: 1;
  }

  .capsule-table :deep(.runtime-dot[data-tone='info']) {
    background-color: var(--qiln-telemetry-cool);
    opacity: 1;
  }

  .capsule-table :deep(.runtime-dot[data-tone='warning']) {
    background-color: var(--qiln-telemetry-elevated);
    opacity: 1;
  }

  .capsule-table :deep(.runtime-dot[data-tone='error']) {
    background-color: var(--qiln-telemetry-critical);
    opacity: 1;
  }
</style>
