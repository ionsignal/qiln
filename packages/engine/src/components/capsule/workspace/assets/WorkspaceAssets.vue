<template>
  <n-flex vertical :size="12">
    <n-text depth="3">
      Paths are inside the capsule. These declarations describe storage and versioning boundaries, not live mount
      health.
    </n-text>
    <n-data-table size="small" :columns="columns" :data="boundaries" :row-key="boundaryKey">
      <template #empty>
        <n-empty description="No storage boundaries declared in the pinned manifest." />
      </template>
    </n-data-table>
    <n-text depth="3">
      Read-only baseline clones are not live shared vaults. Unversioned storage is excluded from snapshot
      restoration; external bind mounts do not preserve historical contents.
    </n-text>
  </n-flex>
</template>

<script setup lang="ts">
  import { h } from 'vue'
  import { NDataTable, NEmpty, NFlex, NTag, NText, type DataTableColumns } from 'naive-ui'
  import type { CapsuleStorageBoundary } from '@qiln/core/client'

  defineProps<{
    boundaries: CapsuleStorageBoundary[]
  }>()

  const kinds = {
    clone: 'Baseline clone',
    empty: 'Managed volume',
    bind: 'External bind mount',
  } satisfies Record<CapsuleStorageBoundary['kind'], string>
  const columns: DataTableColumns<CapsuleStorageBoundary> = [
    {
      title: 'Name',
      key: 'name',
    },
    {
      title: 'Boundary',
      key: 'kind',
      render: boundary => kinds[boundary.kind],
    },
    {
      title: 'Versioning',
      key: 'versioning',
      render({ versioning }) {
        const label =
          versioning === 'versioned' ? 'Versioned' : versioning === 'unversioned' ? 'Not versioned' : 'External'
        return h(
          NTag,
          { size: 'small', bordered: false, type: versioning === 'versioned' ? 'info' : 'default' },
          () => label,
        )
      },
    },
    {
      title: 'Access',
      key: 'readonly',
      render: boundary => (boundary.readonly ? 'Read-only' : 'Writable'),
    },
    {
      title: 'Mount path',
      key: 'mountPath',
      render: boundary => h('code', { style: { overflowWrap: 'anywhere' } }, boundary.mountPath),
    },
  ]
  function boundaryKey(boundary: CapsuleStorageBoundary): string {
    return boundary.name
  }
</script>
