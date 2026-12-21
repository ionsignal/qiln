<template>
  <n-flex vertical :size="20" class="capsule-detail">
    <n-flex justify="space-between" align="flex-start" :size="12">
      <header>
        <h1 class="page-title">Capsule details</h1>
        <n-text depth="3">
          <strong>{{ detail.capsule.name }}</strong>
        </n-text>
      </header>
      <capsule-destroy
        v-if="detail.capsule.lifecycleStatus !== 'destroyed'"
        :capsule="detail.capsule"
        :current-operation="detail.currentOperation" />
    </n-flex>
    <capsule-sync />
    <n-flex
      v-if="detail.currentOperation !== null"
      align="center"
      :size="12"
      role="status"
      aria-live="polite"
      aria-atomic="true">
      <n-spin :size="18" />
      <n-flex vertical :size="5">
        <strong>
          {{ operationLabels[detail.currentOperation.type] }} ·
          {{ operationStates[detail.currentOperation.status].label }}
        </strong>
        <n-text depth="3">Runtime and preview state are shown separately.</n-text>
        <n-text depth="3">
          Accepted {{ formatTimestamp(detail.currentOperation.acceptedAt) }}
          <template v-if="detail.currentOperation.executionStartedAt !== null">
            · Execution started {{ formatTimestamp(detail.currentOperation.executionStartedAt) }}
          </template>
        </n-text>
      </n-flex>
    </n-flex>
    <n-card bordered size="small" class="inspection">
      <template #header>
        <n-flex justify="space-between" align="center" :size="12">
          <h2 class="panel-title">Inspection</h2>
          <n-tag size="small" :bordered="false" :type="lifecycle.tone" :aria-label="`Capsule: ${lifecycle.label}`">
            {{ lifecycle.label }}
          </n-tag>
        </n-flex>
      </template>
      <!-- Preserve mounted runtime controls and their pending intent when a section closes. -->
      <n-collapse :default-expanded-names="['runtime', 'applications']" display-directive="show">
        <n-collapse-item name="runtime">
          <template #header="{ collapsed }">
            <button type="button" class="section-toggle" :aria-expanded="!collapsed">
              <icon :path="mdiConsoleLine" :size="16" aria-hidden="true" />
              Runtime
            </button>
          </template>
          <template #header-extra>
            <n-tag size="small" :bordered="false" :type="runtime.tone">{{ runtime.label }}</n-tag>
          </template>
          <n-flex vertical :size="12">
            <n-descriptions :column="1" label-placement="left" size="small">
              <n-descriptions-item label="Recorded runtime IP">
                <code v-if="detail.capsule.runtimeIp !== null">{{ detail.capsule.runtimeIp }}</code>
                <n-text v-else depth="3">Not recorded</n-text>
              </n-descriptions-item>
              <n-descriptions-item label="Last operation">
                <n-text v-if="outcome === null" depth="3">None recorded</n-text>
                <n-flex v-else vertical align="flex-start" :size="4">
                  <n-flex align="center" :size="6">
                    <n-tag size="small" :bordered="false" :type="outcome.state.tone">{{ outcome.state.label }}</n-tag>
                    <n-text>{{ outcome.label }}</n-text>
                    <n-text depth="3">{{ outcome.at }}</n-text>
                  </n-flex>
                  <n-text v-if="outcome.failure !== null" depth="3">
                    {{ outcome.failure.message }} <code>{{ outcome.failure.code }}</code>
                  </n-text>
                </n-flex>
              </n-descriptions-item>
              <n-descriptions-item label="SSH access">
                <n-text v-if="ssh === null" depth="3">
                  {{ sshAccess === 'uninitialized' ? 'Not initialized' : 'SSH service unavailable' }}
                </n-text>
                <n-flex v-else vertical align="flex-start" :size="4">
                  <n-tag size="small" :bordered="false" :type="sshAccessStates[ssh.state].tone">
                    {{ sshAccessStates[ssh.state].label }}
                  </n-tag>
                  <n-text v-if="ssh.blockReason !== null" depth="3">
                    {{ sshBlockReasons[ssh.blockReason] }}
                  </n-text>
                  <n-text v-if="ssh.state === 'blocked' && detail.capsule.runtimeStatus === 'online'" depth="3">
                    Stop and start the capsule to retry enabling access.
                  </n-text>
                </n-flex>
              </n-descriptions-item>
              <n-descriptions-item label="CPU limit">{{ detail.manifest.cpu }}</n-descriptions-item>
              <n-descriptions-item label="Memory limit">{{ detail.manifest.memory }}</n-descriptions-item>
              <n-descriptions-item label="Declared GPUs">
                {{ detail.manifest.gpu.configured ? detail.manifest.gpu.deviceCount : 'None' }}
              </n-descriptions-item>
            </n-descriptions>
            <capsule-controls :capsule="detail.capsule" :current-operation="detail.currentOperation" />
            <n-text depth="3">
              Recorded runtime state and pinned configuration do not prove application, GPU, or storage health. GPU
              declarations do not prove allocation, exclusivity, or availability.
            </n-text>
          </n-flex>
        </n-collapse-item>
        <n-collapse-item name="applications">
          <template #header="{ collapsed }">
            <button type="button" class="section-toggle" :aria-expanded="!collapsed">
              <icon :path="mdiOpenInNew" :size="16" aria-hidden="true" />
              Applications
            </button>
          </template>
          <template #header-extra>
            <n-text depth="3">{{ applicationsSummary }}</n-text>
          </template>
          <n-empty v-if="detail.previews.length === 0" description="No preview records for this capsule." />
          <n-data-table
            v-else
            size="small"
            :bordered="false"
            :columns="applicationColumns"
            :data="detail.previews"
            :row-key="previewKey" />
        </n-collapse-item>
        <n-collapse-item name="snapshots">
          <template #header="{ collapsed }">
            <button type="button" class="section-toggle" :aria-expanded="!collapsed">
              <icon :path="mdiHistory" :size="16" aria-hidden="true" />
              Snapshots
            </button>
          </template>
          <template #header-extra>
            <n-text depth="3">{{ snapshots.length }} committed</n-text>
          </template>
          <capsule-snapshots
            :capsule="detail.capsule"
            :current-operation="detail.currentOperation"
            :snapshots="snapshots" />
        </n-collapse-item>
        <n-collapse-item name="storage">
          <template #header="{ collapsed }">
            <button type="button" class="section-toggle" :aria-expanded="!collapsed">
              <icon :path="mdiFolderOutline" :size="16" aria-hidden="true" />
              Storage
            </button>
          </template>
          <template #header-extra>
            <n-text depth="3">{{ detail.manifest.storageBoundaries.length }} declared</n-text>
          </template>
          <n-flex vertical :size="12">
            <n-text depth="3">
              Paths are inside the capsule. These declarations describe storage and versioning boundaries, not live
              mount health.
            </n-text>
            <n-data-table
              size="small"
              :bordered="false"
              :columns="storageColumns"
              :data="detail.manifest.storageBoundaries"
              :row-key="storageKey">
              <template #empty>
                <n-empty description="No storage boundaries declared in the pinned manifest." />
              </template>
            </n-data-table>
            <n-text depth="3">
              Read-only baseline clones are not live shared vaults. Unversioned storage is excluded from snapshot
              restoration; external bind mounts do not preserve historical contents.
            </n-text>
          </n-flex>
        </n-collapse-item>
        <n-collapse-item name="configuration">
          <template #header="{ collapsed }">
            <button type="button" class="section-toggle" :aria-expanded="!collapsed">
              <icon :path="mdiCog" :size="16" aria-hidden="true" />
              Configuration
            </button>
          </template>
          <template #header-extra>
            <n-text depth="3">Pinned manifest</n-text>
          </template>
          <n-flex vertical :size="12">
            <n-descriptions :column="1" label-placement="left" size="small">
              <n-descriptions-item label="Blueprint">{{ detail.manifest.blueprint.name }}</n-descriptions-item>
              <n-descriptions-item label="Declared applications">
                {{ detail.manifest.applicationCount }}
              </n-descriptions-item>
            </n-descriptions>
            <n-text depth="3">Configuration pinned to this capsule—not a live infrastructure inventory.</n-text>
          </n-flex>
        </n-collapse-item>
      </n-collapse>
    </n-card>
  </n-flex>
</template>

<script setup lang="ts">
  import { computed, h } from 'vue'
  import {
    NCard,
    NCollapse,
    NCollapseItem,
    NDataTable,
    NDescriptions,
    NDescriptionsItem,
    NEmpty,
    NFlex,
    NSpin,
    NTag,
    NText,
    type DataTableColumns,
  } from 'naive-ui'
  import { mdiCog, mdiConsoleLine, mdiFolderOutline, mdiHistory, mdiOpenInNew } from '@mdi/js'
  import type {
    CapsuleDetail,
    CapsulePreview,
    CapsuleSnapshotSummary,
    CapsuleStorageBoundary,
    SshCapsuleAccessSummary,
  } from '@qiln/core/client'
  import {
    formatTimestamp,
    lifecycleStates,
    operationLabels,
    operationStates,
    previewDescriptions,
    previewStates,
    previewSummary,
    runtimeState,
    sshAccessStates,
    sshBlockReasons,
  } from '../../presentation'
  import { Icon } from '../Icon'
  import CapsuleControls from './CapsuleControls.vue'
  import CapsuleDestroy from './CapsuleDestroy.vue'
  import CapsuleSnapshots from './CapsuleSnapshots.vue'
  import CapsuleSync from './CapsuleSync.vue'
  import PreviewLink from './PreviewLink.vue'

  const props = defineProps<{
    detail: CapsuleDetail
    snapshots: CapsuleSnapshotSummary[]
    sshAccess: SshCapsuleAccessSummary | 'uninitialized' | 'unavailable'
  }>()

  const lifecycle = computed(() => lifecycleStates[props.detail.capsule.lifecycleStatus])
  const runtime = computed(() => runtimeState(props.detail.capsule))
  const applicationsSummary = computed(() => previewSummary(props.detail.previews).label)
  const ssh = computed(() => (typeof props.sshAccess === 'string' ? null : props.sshAccess))
  const outcome = computed(() => {
    const operation = props.detail.lastOutcome
    return (
      operation && {
        label: operationLabels[operation.type],
        state: operationStates[operation.status],
        at: formatTimestamp(operation.completedAt ?? operation.failedAt ?? operation.acceptedAt),
        failure: operation.failure,
      }
    )
  })

  const applicationColumns: DataTableColumns<CapsulePreview> = [
    {
      title: 'Application',
      key: 'applicationName',
    },
    {
      title: 'Preview',
      key: 'status',
      render: preview => {
        const state = previewStates[preview.status]
        return h(NFlex, { vertical: true, align: 'flex-start', size: 4 }, () => [
          h(NTag, { size: 'small', bordered: false, type: state.tone }, () => state.label),
          h(NText, { depth: 3 }, () => previewDescriptions[preview.status]),
        ])
      },
    },
    {
      title: 'Last verified',
      key: 'verifiedAt',
      render: preview => (preview.verifiedAt === null ? 'Not recorded' : formatTimestamp(preview.verifiedAt)),
    },
    {
      title: 'Actions',
      key: 'actions',
      align: 'right',
      render: preview => h(PreviewLink, { preview }),
    },
  ]

  const storageColumns: DataTableColumns<CapsuleStorageBoundary> = [
    {
      title: 'Name',
      key: 'name',
    },
    {
      title: 'Boundary',
      key: 'kind',
      render(boundary) {
        switch (boundary.kind) {
          case 'clone':
            return 'Baseline clone'
          case 'empty':
            return 'Managed volume'
          case 'bind':
            return 'External bind mount'
        }
      },
    },
    {
      title: 'Versioning',
      key: 'versioning',
      render(boundary) {
        const label =
          boundary.versioning === 'versioned'
            ? 'Versioned'
            : boundary.versioning === 'unversioned'
              ? 'Not versioned'
              : 'External'
        return h(
          NTag,
          {
            size: 'small',
            bordered: false,
            type: boundary.versioning === 'versioned' ? 'info' : 'default',
          },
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
      render: boundary => h('code', { class: 'storage-path' }, boundary.mountPath),
    },
  ]

  function previewKey(preview: CapsulePreview): string {
    return preview.id
  }

  function storageKey(boundary: CapsuleStorageBoundary): string {
    return boundary.name
  }
</script>

<style scoped>
  .capsule-detail {
    min-width: 0;
  }

  .page-title {
    margin: 0 0 4px;
    font-size: 24px;
    font-weight: 600;
  }

  .inspection {
    min-width: 0;
  }

  .panel-title {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
  }

  .section-toggle {
    display: flex;
    align-items: center;
    flex: 1;
    gap: 8px;
    min-width: 0;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: start;
    cursor: inherit;
  }

  .section-toggle:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 3px;
    border-radius: 3px;
  }

  .inspection :deep(.storage-path) {
    overflow-wrap: anywhere;
  }
</style>
