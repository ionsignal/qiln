<template>
  <n-layout-sider
    bordered
    :width="56"
    :native-scrollbar="false"
    style="--n-color: transparent"
    content-style="height: 100%;">
    <div class="rail-floating-panel">
      <n-button class="rail-btn rail-logo" quaternary aria-label="Qiln">
        <span v-html="logo" />
      </n-button>
      <n-tooltip v-for="section in sections" :key="section.href" placement="right">
        <template #trigger>
          <n-button
            @click="navigate(section.href)"
            class="rail-btn"
            :type="section === activeSection ? 'primary' : 'default'"
            :quaternary="section !== activeSection"
            :secondary="section === activeSection"
            :aria-label="section.title">
            <template #icon>
              <icon :path="section.icon" />
            </template>
          </n-button>
        </template>
        {{ section.title }}
      </n-tooltip>
    </div>
  </n-layout-sider>
</template>

<script setup lang="ts">
  import { NLayoutSider, NTooltip, NButton } from 'naive-ui'
  import { navigate } from 'vike/client/router'
  import { Icon } from '@/components/Icon'
  import { useQilnNavigation } from '../../composables/useQilnNavigation'
  import logo from '@/assets/logo.svg?raw'

  const { sections, activeSection } = useQilnNavigation()
</script>

<style scoped>
  .rail-floating-panel {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--qiln-row-gap);
    height: 100%;
    margin: 0 5px;
    padding: var(--qiln-row-gap) 0;
    box-sizing: border-box;
    border-top-left-radius: 8px;
    border-top-right-radius: 8px;
    border: 1px solid var(--n-border-color);
    border-bottom: none;
  }

  .rail-btn {
    width: var(--qiln-row-height);
    height: var(--qiln-row-height);
    padding: 0;
    border-radius: 8px;
  }

  .rail-btn.n-button--default-type {
    background-color: rgb(22, 22, 26);
    color: rgba(255, 255, 255, 0.4);
  }

  .rail-btn.n-button--default-type:hover,
  .rail-btn.n-button--default-type:focus-visible {
    background-color: rgba(255, 255, 255, 0.08);
    color: rgba(255, 255, 255, 0.9);
  }

  .rail-btn.rail-logo {
    color: rgba(255, 255, 255, 0.9);
  }

  .rail-logo :deep(svg) {
    display: block;
    width: 20px;
    height: 20px;
  }
</style>
