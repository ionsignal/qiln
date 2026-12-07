import { computed, h } from 'vue'
import type { MenuOption } from 'naive-ui'
import { mdiConsoleLine, mdiViewDashboard } from '@mdi/js'
import { usePageContext } from '@/composables/usePageContext'
import { ALink } from '@/components/ALink'
import { Icon } from '@/components/Icon'

export type QilnContext = 'capsules' | 'operations'

const renderLink = (label: string, href: string) => () =>
  h(ALink, { href, style: 'text-decoration: none;' }, () => label)
const renderIcon = (path: string) => () => h(Icon, { path, size: 14 })

const menus: Record<QilnContext, MenuOption[]> = {
  capsules: [
    {
      label: renderLink('Capsules', '/admin/capsules'),
      key: '/admin/capsules',
      icon: renderIcon(mdiViewDashboard),
    },
  ],
  operations: [
    {
      label: renderLink('Operations', '/admin/operations'),
      key: '/admin/operations',
      icon: renderIcon(mdiConsoleLine),
    },
  ],
}

export function useQilnNavigation() {
  const pageContext = usePageContext()
  const activeContext = computed<QilnContext>(() =>
    pageContext.value.urlPathname?.startsWith('/admin/operations') ? 'operations' : 'capsules',
  )
  const currentMenuTree = computed(() => menus[activeContext.value])
  const activeMenuKey = computed(() => `/admin/${activeContext.value}`)

  return {
    activeContext,
    currentMenuTree,
    activeMenuKey,
  }
}
