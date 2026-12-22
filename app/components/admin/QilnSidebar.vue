<template>
  <n-layout-sider
    bordered
    collapse-mode="width"
    :collapsed-width="0"
    :width="220"
    :show-collapsed-content="false"
    show-trigger
    class="qiln-sidebar">
    <div class="sidebar-layout">
      <div class="sidebar-header">
        <n-text class="sidebar-title">{{ activeSection.title }}</n-text>
      </div>
      <div class="sidebar-menu">
        <n-menu
          :options="activeSection.menu"
          :value="activeSection.href"
          :root-indent="16"
          :indent="8"
          :collapsed="false"
          :collapsed-icon-size="14" />
      </div>
    </div>
  </n-layout-sider>
</template>

<script setup lang="ts">
  import { NLayoutSider, NMenu, NText } from 'naive-ui'
  import { useQilnNavigation } from '../../composables/useQilnNavigation'

  const { activeSection } = useQilnNavigation()
</script>

<style scoped>
  .qiln-sidebar {
    border-top: 1px solid var(--n-border-color);
  }

  .sidebar-layout {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
  }

  .sidebar-header {
    height: var(--qiln-row-height);
    margin-top: var(--qiln-row-gap);
    padding: 0 16px;
    display: flex;
    align-items: center;
    flex-shrink: 0;
  }

  .sidebar-title {
    font-weight: 600;
    letter-spacing: 0.05em;
    font-size: 13px;
    color: var(--n-text-color-1);
  }

  .sidebar-menu {
    flex: 1;
    overflow-y: auto;
  }

  :deep(.n-menu .n-menu-item) {
    margin-top: var(--qiln-row-gap);
  }
</style>
