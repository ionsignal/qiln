<template>
  <workspace-grid>
    <n-card size="small" title="SSH access">
      <n-text v-if="ssh === null" depth="3">
        {{ sshAccess === 'uninitialized' ? 'Not initialized' : 'SSH service unavailable' }}
      </n-text>
      <n-flex v-else vertical :size="4">
        <n-flex align="center" :size="8">
          <status-dot :tone="sshAccessStates[ssh.state].tone" />
          <n-text>{{ sshAccessStates[ssh.state].label }}</n-text>
        </n-flex>
        <n-text v-if="ssh.blockReason !== null" depth="3">{{ sshBlockReasons[ssh.blockReason] }}</n-text>
        <n-text v-if="ssh.state === 'blocked' && detail.capsule.runtimeStatus === 'online'" depth="3">
          Stop and start the capsule to retry enabling access.
        </n-text>
      </n-flex>
    </n-card>
    <n-card v-if="detail.capsule.lifecycleStatus !== 'destroyed'" size="small" title="Destroy capsule">
      <n-text depth="3">
        Permanently deletes the instance, managed volumes, snapshots, and preview routes. The capsule must be active
        and offline.
      </n-text>
      <template #footer>
        <capsule-destroy :capsule="detail.capsule" :current-operation="detail.operation" />
      </template>
    </n-card>
  </workspace-grid>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { NCard, NFlex, NText } from 'naive-ui'
  import type { CapsuleDetail, SshCapsuleAccessSummary } from '@qiln/core/client'
  import { sshAccessStates, sshBlockReasons } from '../../../../presentation'
  import CapsuleDestroy from '../../CapsuleDestroy.vue'
  import StatusDot from '../../StatusDot.vue'
  import WorkspaceGrid from '../WorkspaceGrid.vue'

  const props = defineProps<{
    detail: CapsuleDetail
    sshAccess: SshCapsuleAccessSummary | 'uninitialized' | 'unavailable'
  }>()

  const ssh = computed(() => (typeof props.sshAccess === 'string' ? null : props.sshAccess))
</script>
