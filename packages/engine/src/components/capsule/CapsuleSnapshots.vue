<template>
  <n-flex vertical :size="12">
    <n-flex justify="space-between" align="center" :size="12">
      <n-text depth="3">
        Snapshots capture versioned volumes while the capsule is offline. A fork starts a new capsule from a snapshot.
      </n-text>
      <n-button
        size="small"
        secondary
        :disabled="!canSnapshot"
        :loading="submitting === 'snapshot'"
        @click="context.snapshot(capsule.capsuleId)">
        Create snapshot
      </n-button>
    </n-flex>
    <n-flex v-if="forkSnapshotId !== null" vertical :size="4">
      <n-flex align="center" :size="8">
        <n-text depth="3">
          Fork of <code>{{ forkSnapshotId }}</code>
        </n-text>
        <n-input
          v-model:value="forkName"
          size="small"
          placeholder="Fork name"
          :status="forkNameError === null ? undefined : 'error'"
          :disabled="submitting === 'fork'"
          @keyup.enter="fork" />
        <n-button
          size="small"
          type="primary"
          :disabled="!canFork || forkName.trim() === '' || forkNameError !== null"
          :loading="submitting === 'fork'"
          @click="fork">
          Create fork
        </n-button>
        <n-button size="small" quaternary :disabled="submitting === 'fork'" @click="closeFork">Cancel</n-button>
      </n-flex>
      <n-text v-if="forkNameError !== null" type="error">{{ forkNameError }}</n-text>
    </n-flex>
    <n-data-table size="small" :bordered="false" :columns="columns" :data="snapshots" :row-key="snapshotKey">
      <template #empty>
        <n-empty description="No snapshots have been committed for this capsule." />
      </template>
    </n-data-table>
  </n-flex>
</template>

<script setup lang="ts">
  import { computed, h, ref } from 'vue'
  import { NButton, NDataTable, NEmpty, NFlex, NInput, NText, type DataTableColumns } from 'naive-ui'
  import type { CapsuleCurrentOperation, CapsuleSnapshotSummary, CapsuleState } from '@qiln/core/client'
  import { useCapsuleContext } from '../../composables/useCapsuleContext'
  import { capsuleNameError, formatTimestamp } from '../../presentation'

  const props = defineProps<{
    capsule: CapsuleState
    currentOperation: CapsuleCurrentOperation | null
    snapshots: CapsuleSnapshotSummary[]
  }>()

  const context = useCapsuleContext()
  const forkSnapshotId = ref<string | null>(null)
  const forkName = ref('')

  const submitting = computed(() => context.pending(props.capsule.capsuleId))
  const idle = computed(() => submitting.value === null && context.refreshError.value === null)
  const canSnapshot = computed(
    () => idle.value && props.currentOperation === null && props.capsule.runtimeStatus === 'offline',
  )
  const canFork = computed(() => idle.value && props.capsule.lifecycleStatus === 'active')
  const forkNameError = computed(() => capsuleNameError(forkName.value))

  const columns = computed<DataTableColumns<CapsuleSnapshotSummary>>(() => [
    {
      title: 'Snapshot',
      key: 'id',
      render: snapshot => h('code', snapshot.id),
    },
    {
      title: 'Created',
      key: 'createdAt',
      render: snapshot => formatTimestamp(snapshot.createdAt),
    },
    {
      title: 'Actions',
      key: 'actions',
      align: 'right',
      render: snapshot =>
        h(
          NButton,
          {
            size: 'small',
            secondary: true,
            disabled: !canFork.value,
            onClick: () => openFork(snapshot.id),
          },
          () => 'Fork',
        ),
    },
  ])

  function snapshotKey(snapshot: CapsuleSnapshotSummary): string {
    return snapshot.id
  }

  function openFork(snapshotId: string): void {
    forkSnapshotId.value = snapshotId
    forkName.value = ''
  }

  function closeFork(): void {
    forkSnapshotId.value = null
    forkName.value = ''
  }

  async function fork(): Promise<void> {
    const snapshotId = forkSnapshotId.value
    const name = forkName.value.trim()
    if (!canFork.value || snapshotId === null || name === '' || forkNameError.value !== null) {
      return
    }
    if (await context.fork(props.capsule.capsuleId, snapshotId, name)) {
      closeFork()
    }
  }
</script>
