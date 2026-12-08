<template>
  <n-flex vertical :size="12">
    <n-flex justify="space-between" align="center" :size="12">
      <n-text depth="3">
        Snapshots capture versioned volumes while the capsule is offline. A fork starts a new capsule from a snapshot.
      </n-text>
      <n-button size="small" secondary :disabled="!canCreate" :loading="submitting === 'snapshot'" @click="createSnapshot">
        Create snapshot
      </n-button>
    </n-flex>
    <n-flex v-if="forkSnapshotId !== null" align="center" :size="8">
      <n-text depth="3">
        Fork of <code>{{ forkSnapshotId }}</code>
      </n-text>
      <n-input
        v-model:value="forkName"
        size="small"
        placeholder="Fork name"
        :disabled="submitting === 'fork'"
        @keyup.enter="createFork" />
      <n-button
        size="small"
        type="primary"
        :disabled="!canFork || forkName.trim() === ''"
        :loading="submitting === 'fork'"
        @click="createFork">
        Create fork
      </n-button>
      <n-button size="small" quaternary :disabled="submitting === 'fork'" @click="closeFork">Cancel</n-button>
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
  import { NButton, NDataTable, NEmpty, NFlex, NInput, NText, useMessage, type DataTableColumns } from 'naive-ui'
  import { isTRPCClientError } from '@trpc/client'
  import type {
    CapsuleCurrentOperation,
    CapsuleOperationIdempotencyKey,
    CapsuleOperationReceipt,
    CapsuleSnapshotSummary,
    CapsuleState,
  } from '@qiln/core/client'
  import { useCapsuleContext } from '../../composables/useCapsuleContext'
  import { useOperationIntent } from '../../composables/useOperationIntent'
  import { formatTimestamp } from './presentation'

  type Submission = 'snapshot' | 'fork'

  const props = defineProps<{
    capsule: CapsuleState
    currentOperation: CapsuleCurrentOperation | null
    snapshots: CapsuleSnapshotSummary[]
  }>()

  const labels = { snapshot: 'Snapshot', fork: 'Fork' } satisfies Record<Submission, string>

  const message = useMessage()
  const context = useCapsuleContext()
  const { refreshing, refreshError } = context
  const intent = useOperationIntent()
  const submitting = ref<Submission | null>(null)
  const forkSnapshotId = ref<string | null>(null)
  const forkName = ref('')

  const idle = computed(() => submitting.value === null && !refreshing.value && refreshError.value === null)
  const canCreate = computed(
    () => idle.value && props.currentOperation === null && props.capsule.runtimeStatus === 'offline',
  )
  const canFork = computed(() => idle.value && props.capsule.lifecycleStatus === 'active')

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

  /**
   * A retry of the same intent reuses its key, so an unconfirmed submission
   * cannot become a second operation.
   */
  async function submit(
    kind: Submission,
    fingerprint: string,
    send: (idempotencyKey: CapsuleOperationIdempotencyKey) => Promise<CapsuleOperationReceipt>,
  ): Promise<boolean> {
    const idempotencyKey = intent.keyFor(fingerprint)
    if (idempotencyKey === null) {
      message.error('Unable to generate an operation key. Use a modern browser in a secure context.')
      return false
    }
    submitting.value = kind
    try {
      const receipt = await send(idempotencyKey)
      intent.clear()
      message.success(`${labels[kind]} ${receipt.replayed ? 'already accepted' : 'accepted'}.`)
      return true
    } catch (error: unknown) {
      message.error(
        isTRPCClientError(error)
          ? error.message
          : 'The submission could not be confirmed. Refresh state before retrying.',
      )
      return false
    } finally {
      submitting.value = null
    }
  }

  function createSnapshot(): Promise<boolean> {
    const capsuleId = props.capsule.capsuleId
    return submit('snapshot', `snapshot:${capsuleId}`, idempotencyKey =>
      context.snapshot.create({ capsuleId, idempotencyKey }),
    )
  }

  async function createFork(): Promise<void> {
    const snapshotId = forkSnapshotId.value
    const name = forkName.value.trim()
    if (snapshotId === null || name === '') {
      return
    }
    const accepted = await submit('fork', `fork:${snapshotId}:${name}`, idempotencyKey =>
      context.capsule.fork({ snapshotId, name, idempotencyKey }),
    )
    if (accepted) {
      closeFork()
    }
  }
</script>
