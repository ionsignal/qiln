<template>
  <n-flex justify="space-between" align="center" :size="12">
    <header>
      <h1 class="workspace-title">{{ detail.capsule.name }}</h1>
      <n-text depth="3">{{ detail.manifest.blueprint.name }}</n-text>
    </header>
    <n-flex align="center" :size="12">
      <capsule-status :summary="detail" />
      <capsule-controls :capsule="detail.capsule" :current-operation="detail.operation" />
      <n-dropdown trigger="click" placement="bottom-end" :options="menuOptions" @select="selectAction">
        <n-button size="small" quaternary aria-label="More workspace actions">
          <template #icon>
            <icon :path="mdiDotsHorizontal" :size="16" aria-hidden="true" />
          </template>
        </n-button>
      </n-dropdown>
    </n-flex>
  </n-flex>
</template>

<script setup lang="ts">
  import { NButton, NDropdown, NFlex, NText, useMessage, type DropdownOption } from 'naive-ui'
  import { mdiDotsHorizontal } from '@mdi/js'
  import type { CapsuleDetail } from '@qiln/core/client'
  import { Icon } from '../../Icon'
  import CapsuleControls from '../CapsuleControls.vue'
  import CapsuleStatus from '../CapsuleStatus.vue'

  const props = defineProps<{
    detail: CapsuleDetail
  }>()

  const emit = defineEmits<{
    (event: 'navigate', tab: string): void
  }>()

  const message = useMessage()
  const menuOptions: DropdownOption[] = [
    { key: 'copy', label: 'Copy capsule ID' },
    { key: 'settings', label: 'Settings' },
  ]

  async function selectAction(key: string): Promise<void> {
    if (key === 'settings') {
      emit('navigate', key)
      return
    }
    try {
      await navigator.clipboard.writeText(props.detail.capsule.capsuleId)
      message.success('Capsule ID copied.')
    } catch {
      message.error('The capsule ID could not be copied.')
    }
  }
</script>

<style scoped>
  .workspace-title {
    margin: 0;
    font-size: 24px;
    font-weight: 600;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
</style>
