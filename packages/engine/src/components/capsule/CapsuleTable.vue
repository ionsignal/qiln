<template>
  <n-data-table
    v-model:expanded-row-keys="expandedIds"
    class="capsule-table"
    size="medium"
    :columns="columns"
    :data="capsules"
    :row-key="rowKey"
    :row-props="rowProps"
    :render-expand-icon="renderExpandIcon"
    :bordered="true">
    <template #empty>
      <n-empty :description="emptyDescription" />
    </template>
  </n-data-table>
</template>

<script setup lang="ts">
  import { computed, h, type HTMLAttributes } from 'vue'
  import { Icon } from '../Icon'
  import { NButton, NDataTable, NEmpty, type DataTableColumns } from 'naive-ui'
  import { mdiChevronDown, mdiChevronRight, mdiMinusBox, mdiPlusBox } from '@mdi/js'

  import CapsuleActions from './CapsuleActions.vue'
  import CapsulePeek from './CapsulePeek.vue'
  import CapsuleStatus from './CapsuleStatus.vue'

  import type { CapsuleSummary } from '@qiln/core/client'

  interface ToggleAttributes {
    title?: string
    disabled?: boolean
    onClick?: () => void
    'aria-expanded'?: boolean
    onMousedown?: (event: MouseEvent) => void
  }

  const props = defineProps<{
    capsules: CapsuleSummary[]
    detailHref: (capsuleId: string) => string
    emptyDescription: string
  }>()

  const expandedIds = defineModel<string[]>('expandedIds', { required: true })
  const expandableIds = computed(() => props.capsules.filter(isExpandable).map(rowKey))
  const allExpanded = computed(
    () => expandableIds.value.length > 0 && expandableIds.value.every(id => expandedIds.value.includes(id)),
  )
  const columns: DataTableColumns<CapsuleSummary> = [
    {
      type: 'expand',
      title: renderToggleAll,
      titleAlign: 'center',
      className: 'capsule-expand-column',
      expandable: isExpandable,
      renderExpand: summary =>
        h(CapsulePeek, { key: summary.capsule.capsuleId, summary, style: { paddingInlineStart: '40px' } }),
    },
    {
      title: 'Capsule',
      key: 'identity',
      render: ({ capsule }) =>
        h('a', { href: props.detailHref(capsule.capsuleId), class: 'capsule-name' }, capsule.name),
    },
    {
      title: 'Status',
      key: 'status',
      render: summary => h(CapsuleStatus, { key: summary.capsule.capsuleId, summary }),
    },
    {
      title: 'Applications',
      key: 'applications',
      render: ({ previews }) => previews.map(preview => preview.applicationName).join(', ') || '—',
    },
    {
      title: 'Actions',
      key: 'actions',
      align: 'right',
      render: summary => {
        const { capsuleId } = summary.capsule
        return h(CapsuleActions, {
          summary,
          href: props.detailHref(capsuleId),
          onStart: () => setExpanded([capsuleId], true),
        })
      },
    },
  ]

  function isExpandable({ capsule, operation, outcome }: CapsuleSummary): boolean {
    return operation !== null || outcome !== null || capsule.runtimeStatus === 'online'
  }

  function rowKey(summary: CapsuleSummary): string {
    return summary.capsule.capsuleId
  }

  function rowProps(summary: CapsuleSummary): HTMLAttributes {
    if (!isExpandable(summary)) {
      return {}
    }
    const { capsuleId } = summary.capsule
    return {
      style: { cursor: 'pointer' },
      onClick: event => {
        if (!isInteractive(event.target) && !window.getSelection()?.toString()) {
          setExpanded([capsuleId], !expandedIds.value.includes(capsuleId))
        }
      },
    }
  }

  function isInteractive(target: EventTarget | null): boolean {
    return target instanceof Element && target.closest('a, button, .n-data-table-expand-trigger') !== null
  }

  function setExpanded(capsuleIds: string[], expanded: boolean): void {
    const others = expandedIds.value.filter(id => !capsuleIds.includes(id))
    expandedIds.value = expanded ? [...others, ...capsuleIds] : others
  }

  function renderToggle(icon: string, label: string, attributes: ToggleAttributes = {}) {
    return h(
      NButton,
      {
        size: 'tiny',
        quaternary: true,
        class: 'capsule-expand',
        'aria-label': label,
        ...attributes,
      },
      {
        icon: () => h(Icon, { path: icon, size: 16, 'aria-hidden': true }),
      },
    )
  }

  function renderToggleAll() {
    const icon = allExpanded.value ? mdiMinusBox : mdiPlusBox
    const label = allExpanded.value ? 'Close all capsule peeks' : 'Open all capsule peeks'
    return renderToggle(icon, label, {
      title: label,
      disabled: expandableIds.value.length === 0,
      onClick: () => setExpanded(expandableIds.value, !allExpanded.value),
    })
  }

  function renderExpandIcon({ expanded }: { expanded: boolean }) {
    return renderToggle(
      expanded ? mdiChevronDown : mdiChevronRight,
      expanded ? 'Close capsule peek' : 'Open capsule peek',
      {
        'aria-expanded': expanded,
        onMousedown: event => event.stopPropagation(),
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

  .capsule-table :deep(.capsule-expand-column) {
    padding: 0;
  }

  .capsule-table :deep(.capsule-expand) {
    width: 24px;
    height: 24px;
    padding: 0;
  }

  .capsule-table :deep(.capsule-name) {
    color: inherit;
    font-weight: 500;
    text-decoration: none;
  }

  .capsule-table :deep(.capsule-name:hover) {
    text-decoration: underline;
  }

  .capsule-table :deep(.capsule-name:focus-visible) {
    outline: 2px solid currentColor;
    outline-offset: 3px;
    border-radius: 3px;
  }

  .capsule-table :deep(.status-dot) {
    margin-inline: 3px;
  }
</style>
