<template>
  <n-flex vertical :size="12" class="capsules-page">
    <n-flex align="center" :size="10" class="page-header">
      <h1 class="page-title">{{ isRunningView ? 'Running capsules' : 'Capsules' }}</h1>
      <n-tag
        size="small"
        :bordered="false"
        :aria-label="`${viewCapsules.length} ${isRunningView ? 'running capsules' : 'capsules'}`">
        {{ viewCapsules.length }}
      </n-tag>
    </n-flex>
    <capsule-sync controls-to="#qiln-status-bar" />
    <n-flex justify="space-between" align="center" :size="12">
      <n-input
        v-model:value="search"
        clearable
        autosize
        size="small"
        style="min-width: 312px"
        placeholder="Search capsule names or IDs">
        <template #prefix>
          <icon :path="mdiMagnify" :size="16" aria-hidden="true" />
        </template>
      </n-input>
      <n-flex align="center" :size="12" style="margin-left: auto">
        <checkbox v-if="!isRunningView" v-model:checked="hideHistory" size="small">Hide destroyed and failed</checkbox>
        <n-button
          type="primary"
          size="small"
          color="#cccccc"
          strong
          :disabled="blueprints.length === 0"
          :title="blueprints.length === 0 ? 'The blueprint catalog is unavailable.' : undefined"
          @click="showDrawer = true">
          Create capsule
          <template #icon>
            <icon :path="mdiPlus" :size="16" aria-hidden="true" />
          </template>
        </n-button>
      </n-flex>
    </n-flex>
    <n-text v-if="visible.length !== viewCapsules.length" depth="3" role="status" aria-live="polite">
      Showing {{ visible.length }} of {{ viewCapsules.length }} capsules
    </n-text>
    <capsule-table
      v-model:expanded-ids="expandedIds"
      :capsules="visible"
      :detail-href="capsuleHref"
      :empty-description="emptyDescription" />
    <capsule-create-drawer
      v-model:show="showDrawer"
      :blueprints="blueprints"
      @created="expandCreatedCapsule" />
  </n-flex>
</template>

<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import { NButton, NFlex, NInput, NTag, NText } from 'naive-ui'
  import { mdiMagnify, mdiPlus } from '@mdi/js'
  import { Icon } from '@/components/Icon'
  import { Checkbox } from '@/components/Checkbox'
  import { useData } from '@/composables/useData'
  import { useTRPC } from '@/composables/useTRPC'
  import { usePageContext } from '@/composables/usePageContext'
  import { capsuleHref, useQilnNavigation } from '@/composables/useQilnNavigation'
  import { CapsuleCreateDrawer, CapsuleSync, CapsuleTable, provideCapsules } from '@qiln/engine/client'
  import type { CapsuleListOutput } from '@qiln/core/client'
  import type { Data } from './+data'

  const HISTORY: ReadonlySet<string> = new Set(['destroyed', 'creation_failed'])

  const data = useData<Data>()
  const pageContext = usePageContext()
  const trpc = useTRPC(pageContext.value)
  const { isRunningView } = useQilnNavigation()
  const capsules = ref<CapsuleListOutput>(data.value.capsules)
  const viewCapsules = computed(() =>
    isRunningView.value
      ? capsules.value.filter(({ capsule }) => capsule.lifecycleStatus === 'active' && capsule.runtimeStatus === 'online')
      : capsules.value,
  )
  const expandedIds = ref<string[]>([])
  const search = ref('')
  const hideHistory = ref(false)
  const showDrawer = ref(false)
  const blueprints = computed(() => data.value.manifest?.blueprints ?? [])
  const visible = computed(() => {
    const query = search.value.trim().toLowerCase()
    return viewCapsules.value.filter(
      ({ capsule }) =>
        (!hideHistory.value || !HISTORY.has(capsule.lifecycleStatus)) &&
        (capsule.name.toLowerCase().includes(query) || capsule.capsuleId.includes(query)),
    )
  })
  const emptyDescription = computed(() => {
    if (viewCapsules.value.length > 0) {
      return 'No capsules match the current filters.'
    }
    return isRunningView.value
      ? 'No capsules are running. Start a capsule from All capsules.'
      : 'No capsules yet. Create a capsule from a blueprint to begin.'
  })

  function expandCreatedCapsule(capsuleId: string): void {
    if (!expandedIds.value.includes(capsuleId)) {
      expandedIds.value.push(capsuleId)
    }
  }

  watch(data, next => {
    if (next?.capsules) {
      capsules.value = next.capsules
    }
  })

  provideCapsules({
    client: trpc.engine,
    navigationSignal: () => pageContext.value.abortSignal,
    read: signal => trpc.engine.capsule.list.query(undefined, { signal }),
    apply: next => {
      capsules.value = next
    },
    onError: error => {
      console.error('[Qiln Admin] Capsule index synchronization failed:', error)
    },
  })
</script>

<style scoped>
  .capsules-page {
    max-width: 1440px;
    min-width: 0;
  }

  .page-header {
    padding-bottom: 16px;
    border-bottom: 1px solid var(--qiln-surface-border-strong);
  }

  .page-title {
    margin: 0;
    font-size: 24px;
    font-weight: 600;
  }
</style>
