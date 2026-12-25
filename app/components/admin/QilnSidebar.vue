<template>
  <n-layout-sider
    v-if="activeSection"
    v-model:collapsed="collapsed"
    collapse-mode="width"
    :collapsed-width="0"
    :width="248"
    :show-collapsed-content="false"
    show-trigger
    trigger-style="top: 29px; right: 22px"
    collapsed-trigger-style="top: 29px; left: -40px; background: none"
    class="qiln-sidebar"
    :class="{ 'is-expanded': !collapsed }">
    <nav class="sidebar-layout" :aria-label="activeSection.title" :inert="collapsed">
      <div class="sidebar-header" aria-live="polite">
        <n-text class="sidebar-title">{{ activeSection.title }}</n-text>
        <n-tag v-if="activeSection.previewDescription" size="small" :bordered="false">Preview</n-tag>
      </div>
      <n-menu
        class="sidebar-menu"
        :options="menuOptions"
        :value="activeHref"
        :theme-overrides="sidebarMenuOverrides"
        :node-props="menuNodeProps"
        :root-indent="14"
        :indent="0"
        :collapsed="false"
        :collapsed-icon-size="20" />
    </nav>
  </n-layout-sider>
</template>

<script setup lang="ts">
  import { computed, h } from 'vue'
  import { NLayoutSider, NMenu, NTag, NText, type MenuNodeProps, type MenuOption } from 'naive-ui'
  import { ALink } from '@/components/ALink'
  import { Icon } from '@/components/Icon'
  import { capsulesHref, useQilnNavigation, type NavigationItem } from '@/composables/useQilnNavigation'
  import { sidebarMenuOverrides } from '@/renderer/layout/adminThemeOverrides'

  const { activeSection, activeHref, collapsed, recent } = useQilnNavigation()
  const menuNodeProps: MenuNodeProps = ({ type }) => ({
    style:
      type === 'group'
        ? 'height: 28px; margin-top: 0; font-size: 12px; font-weight: 500; white-space: nowrap'
        : 'margin-top: 2px',
  })

  const menuOptions = computed<MenuOption[]>(() => {
    const section = activeSection.value
    if (!section) {
      return []
    }
    const options = section.items.map(menuItem)
    if (section.href === capsulesHref) {
      const { title, items } = recent.value
      options.push(
        { type: 'divider', key: 'recent-divider', props: { style: { margin: '12px' } } },
        {
          type: 'group',
          key: 'recent',
          label: title,
          children: items.length
            ? items.map(menuItem)
            : [{ key: 'empty-recent', label: 'No recent visits', disabled: true }],
        },
      )
    }
    return options
  })

  function menuItem({ label, href, icon }: NavigationItem): MenuOption {
    return {
      key: href ?? label,
      disabled: !href,
      label: href
        ? () =>
            h(
              ALink,
              { href, title: label, 'aria-current': href === activeHref.value ? 'page' : undefined },
              () => label,
            )
        : label,
      icon: icon ? () => h(Icon, { path: icon, size: 16, 'aria-hidden': true }) : undefined,
    }
  }
</script>

<style scoped>
  .qiln-sidebar.is-expanded {
    border-top-left-radius: var(--qiln-surface-radius);
    border-top: 1px solid var(--n-border-color);
    border-inline: 1px solid var(--n-border-color);
  }

  .sidebar-layout {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-width: 0;
    overflow: hidden;
  }

  .sidebar-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    line-height: 58px;
    flex: 0 0 44px;
    gap: 8px;
    padding: 0 42px 0 12px;
  }

  .sidebar-title {
    font-size: 16px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .sidebar-menu {
    flex: 1;
    min-height: 0;
    padding-top: 2px;
    overflow: hidden auto;
  }

  .sidebar-menu :deep(.n-menu-item-content:has(a:focus-visible)::before) {
    outline: 2px solid currentColor;
    outline-offset: -2px;
  }
</style>
