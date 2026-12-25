<template>
  <n-layout-sider
    width="var(--qiln-rail-width)"
    :native-scrollbar="false"
    style="--n-color: transparent"
    content-style="display: flex; min-height: 100%;">
    <nav class="rail-panel" aria-label="Global navigation">
      <span class="rail-logo" role="img" aria-label="Qiln" v-html="logo" />
      <n-button
        v-for="section in sections"
        :key="section.key"
        tag="a"
        :href="section.href"
        strong
        class="rail-button"
        :class="{ 'rail-settings': section.key === 'settings' }"
        quaternary
        :theme-overrides="railButtonOverrides"
        :aria-label="section.title"
        :aria-current="section === activeSection ? 'location' : undefined"
        @click.exact.prevent="selectSection(section)">
        <span class="rail-content">
          <span class="rail-icon" aria-hidden="true">
            <icon :path="section.icon" :size="section === activeSection ? 14 : 18" />
          </span>
          <span>{{ section.railLabel ?? section.title }}</span>
        </span>
      </n-button>
    </nav>
  </n-layout-sider>
</template>

<script setup lang="ts">
  import { NButton, NLayoutSider } from 'naive-ui'
  import { Icon } from '@/components/Icon'
  import { useQilnNavigation } from '@/composables/useQilnNavigation'
  import { railButtonOverrides } from '@/renderer/layout/adminThemeOverrides'
  import logo from '@/assets/logo.svg?raw'

  const { sections, activeSection, selectSection } = useQilnNavigation()
</script>

<style scoped>
  .rail-panel {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    gap: var(--qiln-rail-gutter);
    min-width: 0;
    margin: 0 var(--qiln-rail-gutter);
    padding: var(--qiln-rail-gutter);
    box-sizing: border-box;
    border-radius: var(--qiln-surface-radius) var(--qiln-surface-radius) 0 0;
    border: 1px solid var(--n-border-color);
    border-bottom: none;
  }

  .rail-button,
  .rail-logo {
    width: var(--qiln-rail-tile-size);
    flex-shrink: 0;
  }

  .rail-button:focus:not(:hover) {
    background-color: var(--n-color);
  }

  .rail-button:focus-visible {
    outline: 2px solid rgba(255, 255, 255, 0.9);
    outline-offset: -2px;
  }

  .rail-content {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    color: rgba(255, 255, 255, 0.65);
    white-space: nowrap;
    transition: color 0.3s var(--n-bezier);
  }

  .rail-icon {
    display: grid;
    place-items: center;
    width: 18px;
    height: 18px;
  }

  .rail-button:hover .rail-content {
    color: rgba(255, 255, 255, 0.9);
  }

  .rail-button[aria-current] .rail-content {
    color: #fff;
  }

  .rail-button[aria-current] .rail-icon {
    border-radius: 4px;
    background-color: #fff;
    color: #17212d;
  }

  .rail-settings {
    margin-top: auto;
  }

  .rail-logo {
    display: grid;
    place-items: center;
    height: var(--qiln-rail-tile-size);
    color: rgba(255, 255, 255, 0.9);
  }

  .rail-logo :deep(svg) {
    display: block;
    width: 22px;
    height: 22px;
  }
</style>
