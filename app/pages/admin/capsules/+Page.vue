<template>
  <n-flex vertical :size="10" class="capsules-page">
    <div class="toolbar-heading">
      <h1 class="page-title">Capsules</h1>
      <n-tag size="small" :bordered="false" :aria-label="`${capsules.length} capsules`">
        {{ capsules.length }}
      </n-tag>
    </div>
    <n-text depth="3">Runtime, previews, and current activity. Expand a capsule for quick controls.</n-text>
    <capsule-sync />
    <n-space align="center" justify="end" :size="10" :wrap-item="false">
      <checkbox v-model:checked="hideHistory" size="small">Hide destroyed and failed</checkbox>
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
    </n-space>
    <n-text v-if="visible.length !== capsules.length" depth="3" role="status" aria-live="polite">
      Showing {{ visible.length }} of {{ capsules.length }} capsules
    </n-text>
    <capsule-table
      v-model:expanded-id="expandedCapsuleId"
      :capsules="visible"
      :detail-href="capsuleHref"
      :empty-description="emptyDescription" />
    <capsule-create-drawer
      v-model:show="showDrawer"
      :blueprints="blueprints"
      @created="expandedCapsuleId = $event" />
  </n-flex>
</template>

<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import { NButton, NFlex, NInput, NSpace, NTag, NText } from 'naive-ui'
  import { mdiMagnify, mdiPlus } from '@mdi/js'
  import { Icon } from '@/components/Icon'
  import { Checkbox } from '@/components/Checkbox'
  import { useData } from '@/composables/useData'
  import { useTRPC } from '@/composables/useTRPC'
  import { usePageContext } from '@/composables/usePageContext'
  import { CapsuleCreateDrawer, CapsuleSync, CapsuleTable, provideCapsules } from '@qiln/engine/client'
  import type { CapsuleListOutput } from '@qiln/core/client'
  import type { Data } from './+data'

  const HISTORY: ReadonlySet<string> = new Set(['destroyed', 'creation_failed'])

  const data = useData<Data>()
  const pageContext = usePageContext()
  const trpc = useTRPC(pageContext.value)
  const capsules = ref<CapsuleListOutput>(data.value.capsules)
  const newestRunning = data.value.capsules
    .flatMap(({ operation }) => operation ?? [])
    .sort((left, right) => right.acceptedAt.localeCompare(left.acceptedAt))[0]
  const expandedCapsuleId = ref(newestRunning?.capsuleId ?? null)
  const search = ref('')
  const hideHistory = ref(false)
  const showDrawer = ref(false)
  const blueprints = computed(() => data.value.manifest?.blueprints ?? [])
  const visible = computed(() => {
    const query = search.value.trim().toLowerCase()
    return capsules.value.filter(
      ({ capsule }) =>
        (!hideHistory.value || !HISTORY.has(capsule.lifecycleStatus)) &&
        (capsule.name.toLowerCase().includes(query) || capsule.capsuleId.includes(query)),
    )
  })
  const emptyDescription = computed(() =>
    capsules.value.length === 0
      ? 'No capsules yet. Create a capsule from a blueprint to begin.'
      : 'No capsules match the current filters.',
  )

  watch(data, next => {
    if (next?.capsules) {
      capsules.value = next.capsules
    }
  })

  provideCapsules({
    client: trpc.engine,
    scope: () => pageContext.value,
    read: () => trpc.engine.capsule.list.query(),
    apply: next => {
      capsules.value = next
    },
    onError: error => {
      console.error('[Qiln Admin] Capsule index synchronization failed:', error)
    },
  })

  function capsuleHref(capsuleId: string): string {
    return `/admin/capsules/${encodeURIComponent(capsuleId)}`
  }
</script>

<style scoped>
  .capsules-page {
    max-width: 1440px;
    min-width: 0;
  }

  .page-title {
    margin: 0;
    font-size: 24px;
    font-weight: 600;
  }

  .toolbar-heading {
    display: flex;
    align-items: center;
    gap: 10px;
  }
</style>
