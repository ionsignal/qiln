<template>
  <n-flex vertical :size="20" class="capsule-page">
    <nav aria-label="Capsule navigation">
      <a-link href="/admin/capsules" class="back-link">
        <icon :path="mdiArrowLeft" :size="16" aria-hidden="true" />
        <span>Back to capsules</span>
      </a-link>
    </nav>
    <capsule-detail-dashboard
      :key="page.detail.capsule.capsuleId"
      :detail="page.detail"
      :snapshots="page.snapshots"
      :ssh-access="page.sshAccess" />
  </n-flex>
</template>

<script setup lang="ts">
  import { onUnmounted, ref, watch } from 'vue'
  import { NFlex } from 'naive-ui'
  import { mdiArrowLeft } from '@mdi/js'
  import { ALink } from '@/components/ALink'
  import { Icon } from '@/components/Icon'
  import { useCapsuleEventStream } from '@/composables/useCapsuleEventStream'
  import { useData } from '@/composables/useData'
  import { usePageContext } from '@/composables/usePageContext'
  import { useTRPC } from '@/composables/useTRPC'
  import { CapsuleDetailDashboard, provideCapsules } from '@qiln/engine/client'
  import { readCapsule } from './read'
  import type { Data } from './+data'

  const data = useData<Data>()
  const pageContext = usePageContext()
  const trpc = useTRPC(pageContext.value)
  const page = ref<Data>(data.value)

  let disposed = false

  const { subscribe } = useCapsuleEventStream(refreshAfterConnection)
  const capsuleContext = provideCapsules({
    client: trpc.engine,
    refresh: refreshPage,
    isEventRelevant: event => event.capsuleId === pageContext.value.routeParams?.capsuleId,
    onError: error => {
      console.error('[Qiln Admin] Capsule detail refresh failed:', error)
    },
    subscribe,
  })

  watch(data, nextData => {
    if (nextData !== undefined) {
      page.value = nextData
    }
  })

  async function refreshPage(): Promise<void> {
    const scope = pageContext.value
    const capsuleId = scope.routeParams?.capsuleId
    if (!capsuleId) {
      return
    }
    try {
      const nextPage = await readCapsule(trpc, capsuleId)
      if (!disposed && pageContext.value === scope) {
        page.value = nextPage
      }
    } catch (error: unknown) {
      if (!disposed && pageContext.value === scope) {
        throw error
      }
    }
  }

  function refreshAfterConnection(): Promise<void> {
    return capsuleContext.refresh()
  }

  onUnmounted(() => {
    disposed = true
  })
</script>

<style scoped>
  .capsule-page {
    max-width: 1440px;
    min-width: 0;
  }

  .back-link {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: inherit;
    font-size: 13px;
    text-decoration: none;
  }

  .back-link:hover {
    text-decoration: underline;
  }

  .back-link:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 4px;
    border-radius: 3px;
  }
</style>
