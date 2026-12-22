import { computed, h } from 'vue'
import type { MenuOption } from 'naive-ui'
import { mdiConsoleLine, mdiCubeOutline, mdiViewDashboard } from '@mdi/js'
import { usePageContext } from '@/composables/usePageContext'
import { ALink } from '@/components/ALink'
import { Icon } from '@/components/Icon'

function menuLink(label: string, href: string, iconPath: string): MenuOption {
  return {
    key: href,
    label: () => h(ALink, { href }, () => label),
    icon: () => h(Icon, { path: iconPath, size: 14 }),
  }
}

const sections = {
  capsules: {
    title: 'Capsules',
    href: '/admin/capsules',
    icon: mdiCubeOutline,
    menu: [menuLink('Capsules', '/admin/capsules', mdiViewDashboard)],
  },
  operations: {
    title: 'Operations',
    href: '/admin/operations',
    icon: mdiConsoleLine,
    menu: [menuLink('Operations', '/admin/operations', mdiConsoleLine)],
  },
}

export function useQilnNavigation() {
  const pageContext = usePageContext()
  const activeSection = computed(() =>
    pageContext.value.urlPathname?.startsWith('/admin/operations') ? sections.operations : sections.capsules,
  )
  return {
    sections,
    activeSection,
  }
}
