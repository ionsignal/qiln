<template>
  <n-flex vertical :size="20" class="capsule-page">
    <nav aria-label="Capsule navigation">
      <a :href="capsulesHref" class="back-link">
        <icon :path="mdiArrowLeft" :size="16" aria-hidden="true" />
        <span>Capsules</span>
      </a>
    </nav>
    <capsule-workspace
      :key="page.detail.capsule.capsuleId"
      :detail="page.detail"
      :snapshots="page.snapshots"
      :ssh-access="page.sshAccess"
      sync-controls-to="#qiln-status-bar" />
  </n-flex>
</template>

<script setup lang="ts">
  import { onMounted, ref, watch } from 'vue'
  import { NFlex } from 'naive-ui'
  import { mdiArrowLeft } from '@mdi/js'
  import { Icon } from '@/components/Icon'
  import { useData } from '@/composables/useData'
  import { usePageContext } from '@/composables/usePageContext'
  import { capsulesHref, useQilnNavigation } from '@/composables/useQilnNavigation'
  import { useTRPC } from '@/composables/useTRPC'
  import { CapsuleWorkspace, provideCapsules } from '@qiln/engine/client'
  import { readCapsule } from './read'
  import type { Data } from './+data'

  const data = useData<Data>()
  const pageContext = usePageContext()
  const trpc = useTRPC(pageContext.value)
  const { rememberWorkspace } = useQilnNavigation()
  const page = ref<Data>(data.value)
  const capsuleId = () => page.value.detail.capsule.capsuleId

  onMounted(() => rememberWorkspace(page.value.detail.capsule))

  watch(data, next => {
    if (next?.detail) {
      page.value = next
      rememberWorkspace(next.detail.capsule)
    }
  })

  provideCapsules({
    client: trpc.engine,
    navigationSignal: () => pageContext.value.abortSignal,
    read: signal => readCapsule(trpc, capsuleId(), signal),
    apply: next => {
      page.value = next
    },
    isEventRelevant: event => event.capsuleId === capsuleId(),
    onError: error => {
      console.error('[Qiln Admin] Capsule detail synchronization failed:', error)
    },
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
