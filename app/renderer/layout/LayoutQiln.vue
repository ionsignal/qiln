<template>
  <n-config-provider :theme="darkTheme" :locale="enUS" :date-locale="dateEnUS" :theme-overrides="adminThemeOverrides">
    <n-global-style />
    <n-notification-provider>
      <n-message-provider :duration="6000">
        <n-dialog-provider>
          <n-loading-bar-provider :to="false">
            <transition-dispatcher />
            <n-layout position="absolute" class="qiln-admin-root">
              <n-layout-header class="admin-header-grid">
                <div />
                <div class="header-center">
                  <n-auto-complete
                    ref="searchRef"
                    class="command-palette"
                    placeholder="Go to page..."
                    size="small"
                    v-model:value="searchValue"
                    :options="searchOptions"
                    :render-label="renderSearchLabel"
                    :input-props="{ 'aria-label': 'Go to page' }"
                    :get-show="() => true"
                    clear-after-select
                    blur-after-select
                    @select="handleSearchSelect"
                    @focus="isSearchFocused = true"
                    @blur="isSearchFocused = false">
                    <template #prefix>
                      <icon :path="mdiMagnify" :size="16" style="opacity: 0.5; margin-right: 4px" />
                    </template>
                    <template #suffix>
                      <div v-if="!searchValue && !isSearchFocused" class="search-shortcut">{{ searchShortcut }}</div>
                    </template>
                  </n-auto-complete>
                </div>
                <div class="header-right">
                  <n-dropdown placement="bottom-end" :options="userMenuOptions" @select="handleUserMenuSelect">
                    <div class="user-profile-trigger" aria-label="Account menu">
                      <n-avatar round size="small">{{ initials }}</n-avatar>
                      <icon :path="mdiChevronDown" :size="16" style="opacity: 0.5" />
                    </div>
                  </n-dropdown>
                </div>
              </n-layout-header>
              <n-layout has-sider position="absolute" style="top: 48px; bottom: 0">
                <qiln-rail />
                <qiln-sidebar />
                <div class="qiln-main" :style="{ borderColor: adminThemeOverrides.common?.dividerColor }">
                  <n-layout-content
                    ref="contentRef"
                    native-scrollbar
                    content-style="padding: 32px;"
                    @scroll="rememberScroll">
                    <slot />
                  </n-layout-content>
                  <n-layout-footer id="qiln-status-bar" bordered class="status-bar" />
                </div>
              </n-layout>
            </n-layout>
          </n-loading-bar-provider>
        </n-dialog-provider>
      </n-message-provider>
    </n-notification-provider>
  </n-config-provider>
</template>

<script lang="ts" setup>
  import 'vfonts/Roboto.css'
  import 'vfonts/FiraCode.css'
  import { h, computed, ref, watch, onMounted, onUnmounted, defineComponent } from 'vue'
  import { navigate } from 'vike/client/router'
  import { mdiChevronDown, mdiLogout, mdiMagnify } from '@mdi/js'
  import {
    NConfigProvider,
    NGlobalStyle,
    NNotificationProvider,
    NMessageProvider,
    NDialogProvider,
    NLoadingBarProvider,
    NAutoComplete,
    useLoadingBar,
    NLayout,
    NLayoutHeader,
    NLayoutContent,
    NLayoutFooter,
    NDropdown,
    NAvatar,
    darkTheme,
    enUS,
    dateEnUS,
    type AutoCompleteInst,
    type AutoCompleteOption,
    type DropdownOption,
    type LayoutInst,
  } from 'naive-ui'
  import { Icon } from '@/components/Icon'
  import { usePageContext } from '@/composables/usePageContext'
  import { provideQilnNavigation } from '@/composables/useQilnNavigation'
  import { useTRPC } from '@/composables/useTRPC'
  import { transitionBus } from '@/renderer/utils/transitions'
  import { adminThemeOverrides } from '@/renderer/layout/adminThemeOverrides'
  import QilnRail from '@/components/admin/QilnRail.vue'
  import QilnSidebar from '@/components/admin/QilnSidebar.vue'
  import type { PageContext } from 'vike/types'

  const TransitionDispatcher = defineComponent({
    name: 'TransitionDispatcher',
    setup() {
      const loadingBar = useLoadingBar()
      const onStart = () => loadingBar.start()
      const onFinish = () => loadingBar.finish()

      onMounted(() => {
        transitionBus.on('start', onStart)
        transitionBus.on('finish', onFinish)
      })

      onUnmounted(() => {
        transitionBus.off('start', onStart)
        transitionBus.off('finish', onFinish)
      })

      return () => null
    },
  })

  const pageContext = usePageContext()
  const trpc = useTRPC(pageContext.value)

  const { sections, recent } = provideQilnNavigation(pageContext)
  const searchRef = ref<AutoCompleteInst | null>(null)
  const searchShortcut = ref('Ctrl+K')
  const searchValue = ref('')
  const isSearchFocused = ref(false)
  const username = computed(() => pageContext.value.user?.username ?? '')
  const initials = computed(() => username.value.slice(0, 2).toUpperCase() || '?')
  const contentRef = ref<LayoutInst | null>(null)
  const scrollPositions = new Map<string, number>()

  function scrollKey({ urlParsed }: PageContext): string {
    return `${urlParsed.pathname}${urlParsed.searchOriginal ?? ''}`
  }

  function rememberScroll(event: Event): void {
    if (event.target instanceof Element) {
      scrollPositions.set(scrollKey(pageContext.value), event.target.scrollTop)
    }
  }

  watch(
    pageContext,
    (next, previous) => {
      if (next.isHistoryNavigation) {
        contentRef.value?.scrollTo({ top: scrollPositions.get(scrollKey(next)) ?? 0 })
      } else if (next.urlParsed.pathname !== previous.urlParsed.pathname) {
        contentRef.value?.scrollTo({ top: 0 })
      }
    },
    { flush: 'post' },
  )

  watch(
    () => pageContext.value.user?.id,
    () => scrollPositions.clear(),
    { flush: 'sync' },
  )

  const focusSearchOnShortcut = (event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault()
      searchRef.value?.focus()
    }
  }

  onMounted(() => {
    if (typeof navigator !== 'undefined' && navigator.platform.toUpperCase().indexOf('MAC') >= 0) {
      searchShortcut.value = '⌘K'
    }
    window.addEventListener('keydown', focusSearchOnShortcut)
  })

  onUnmounted(() => {
    window.removeEventListener('keydown', focusSearchOnShortcut)
  })

  const searchOptions = computed(() => {
    const query = searchValue.value?.trim().toLowerCase() ?? ''
    return [...sections, recent.value]
      .map(({ title, items }) => ({
        type: 'group' as const,
        label: title,
        key: title,
        children: items.flatMap(({ label, href, icon }) =>
          href && label.toLowerCase().includes(query) ? [{ label, value: href, icon }] : [],
        ),
      }))
      .filter(group => group.children.length > 0)
  })

  function renderSearchLabel({ label, icon }: AutoCompleteOption) {
    if (typeof icon !== 'string') {
      return label
    }
    return h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
      h(Icon, { path: icon, size: 14, style: { opacity: 0.5 }, 'aria-hidden': true }),
      h('span', label),
    ])
  }

  function handleSearchSelect(value: string | number): void {
    const destination = searchOptions.value.flatMap(group => group.children).find(item => item.value === value)
    if (destination) {
      void navigate(destination.value)
    }
  }

  const userMenuOptions = computed<DropdownOption[]>(() => [
    {
      label: username.value || 'Signed out',
      key: 'user',
      disabled: true,
    },
    {
      type: 'divider',
      key: 'divider',
    },
    {
      label: 'Log out',
      key: 'logout',
      icon: () => h(Icon, { path: mdiLogout, size: 14 }),
    },
  ])

  async function logout(): Promise<void> {
    try {
      await trpc.auth.logout.mutate()
      window.location.assign('/login')
    } catch (error: unknown) {
      console.error('[Auth] Logout failed.', error)
    }
  }

  function handleUserMenuSelect(key: string | number): void {
    if (key === 'logout') {
      void logout()
    }
  }
</script>

<style scoped>
  .admin-header-grid {
    display: grid;
    grid-template-columns: 1fr minmax(200px, 400px) 1fr;
    align-items: center;
    height: 48px;
    padding: 0 5px 0 10px;
  }

  .header-center {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
  }

  .header-right {
    display: flex;
    align-items: center;
    justify-content: flex-end;
  }

  .command-palette {
    width: 100%;
    max-width: 320px;
  }

  .search-shortcut {
    display: flex;
    height: 17px;
    font-size: 10px;
    font-weight: 600;
    line-height: 12px;
    color: rgba(255, 255, 255, 0.4);
    background: rgba(255, 255, 255, 0.1);
    padding: 0 4px 0 3px;
    border-radius: 8px;
    pointer-events: none;
    user-select: none;
    align-items: center;
    justify-content: center;
  }

  .user-profile-trigger {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 8px;
    border-radius: 6px;
    cursor: pointer;
    transition: background-color 0.3s var(--n-bezier);
  }

  .user-profile-trigger:hover {
    background-color: rgba(255, 255, 255, 0.08);
  }

  .qiln-main {
    display: flex;
    flex: 1;
    flex-direction: column;
    overflow: hidden;
    border-style: solid;
    border-width: 1px 0 0 1px;
    border-top-left-radius: var(--qiln-surface-radius);
  }

  .qiln-sidebar.is-expanded + .qiln-main {
    border-left-width: 0;
    border-top-left-radius: 0;
  }

  .status-bar {
    display: flex;
    flex: 0 0 var(--qiln-row-height);
    align-items: center;
    padding: 0 16px;
    font-size: 12px;
  }

  .qiln-sidebar {
    transition-property: min-width, max-width, transform;
  }

  .qiln-sidebar :deep(.n-layout-sider-scroll-container) {
    transition: none;
  }
</style>

<style>
  body {
    overflow: hidden;
  }

  .qiln-admin-root {
    --qiln-row-height: 34px;
    --qiln-row-gap: 6px;
    --qiln-rail-width: 64px;
    --qiln-rail-gutter: 3px;
    --qiln-rail-tile-size: 50px;
    --qiln-surface-radius: 8px;
    --qiln-telemetry-cool: #8b5cf6;
    --qiln-telemetry-healthy: #22c55e;
    --qiln-telemetry-elevated: #f59e0b;
    --qiln-telemetry-critical: #f43f5e;
    --qiln-surface-border-strong: rgba(255, 255, 255, 0.08);
    --qiln-surface-highlight: rgba(255, 255, 255, 0.025);
  }
</style>
