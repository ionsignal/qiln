import { computed, inject, provide, ref, shallowRef, watch } from 'vue'
import { navigate } from 'vike/client/router'
import {
  mdiAccountGroupOutline,
  mdiCogOutline,
  mdiCubeOutline,
  mdiExpansionCardVariant,
  mdiFolderMultipleOutline,
  mdiHistory,
  mdiPlayCircleOutline,
  mdiStarOutline,
  mdiViewDashboardOutline,
  mdiViewListOutline,
} from '@mdi/js'
import type { InjectionKey, Ref } from 'vue'
import type { PageContext } from 'vike/types'
import type { CapsuleState } from '@qiln/core/client'

export const capsulesHref = '/admin/capsules'

const runningHref = `${capsulesHref}?view=running`
const recentLimit = 8

type Workspace = Pick<CapsuleState, 'capsuleId' | 'name'>

export interface NavigationItem {
  label: string
  icon?: string
  href?: string
}

interface Section {
  key: string
  title: string
  railLabel?: string
  icon: string
  href: string
  items: NavigationItem[]
  previewDescription?: string
}

export function capsuleHref(capsuleId: string): string {
  return `${capsulesHref}/${encodeURIComponent(capsuleId)}`
}

function preview(key: string, description: string, labels: string[]) {
  return {
    key,
    href: `/admin/preview/${key}`,
    previewDescription: description,
    items: labels.map(label => ({ label })),
  }
}

const capsules: Section = {
  key: 'capsules',
  title: 'Capsules',
  icon: mdiCubeOutline,
  href: capsulesHref,
  items: [
    { label: 'All capsules', icon: mdiViewListOutline, href: capsulesHref },
    { label: 'Running', icon: mdiPlayCircleOutline, href: runningHref },
    { label: 'Favorites', icon: mdiStarOutline },
  ],
}

const sections: Section[] = [
  {
    title: 'Home',
    icon: mdiViewDashboardOutline,
    ...preview('dashboard', 'See your recent capsules, favorites, and common actions in one place.', [
      'Overview',
      'Quick launch',
      'Favorites',
      'Recent',
    ]),
  },
  capsules,
  {
    title: 'Assets',
    icon: mdiFolderMultipleOutline,
    ...preview('assets', 'Manage models, LoRAs, datasets, and shared folders across your capsules.', [
      'Models',
      'LoRAs',
      'Datasets',
      'Shared folders',
    ]),
  },
  {
    title: 'Compute',
    icon: mdiExpansionCardVariant,
    ...preview('compute', 'Monitor GPU availability, host utilization, and compute costs.', [
      'Overview',
      'GPUs',
      'Hosts',
      'Utilization',
      'Costs',
    ]),
  },
  {
    title: 'Shared with me',
    railLabel: 'Shared',
    icon: mdiAccountGroupOutline,
    ...preview('shared', 'Find capsules shared with you and manage workspace invitations.', [
      'Shared capsules',
      'Invitations',
    ]),
  },
  {
    title: 'Activity',
    icon: mdiHistory,
    ...preview('activity', 'Review capsule operations and track your experiments.', [
      'All activity',
      'Operations',
      'Experiments',
    ]),
  },
  {
    title: 'Settings',
    icon: mdiCogOutline,
    ...preview('settings', 'Manage your profile, SSH keys, infrastructure, and preferences.', [
      'Profile',
      'SSH keys',
      'Infrastructure',
      'Preferences',
    ]),
  },
]

/**
 * Preview routes resolve only registered preview sections. Functional sections
 * retain their own routes and cannot be rendered through a preview URL.
 */
export function getPreview(key: string | undefined) {
  const section = sections.find(section => section.key === key)
  if (!section?.previewDescription) {
    return null
  }
  return {
    title: section.title,
    icon: section.icon,
    description: section.previewDescription,
  }
}

const navigationKey: InjectionKey<ReturnType<typeof provideQilnNavigation>> = Symbol('QilnNavigation')

/**
 * Navigation state belongs to one layout instance. The URL determines both
 * the selected rail section and its sidebar, including preview destinations.
 */
export function provideQilnNavigation(pageContext: Ref<PageContext>) {
  const collapsed = ref(false)
  const workspaces = shallowRef<Workspace[]>([])
  const pathname = computed(() => pageContext.value.urlParsed.pathname.replace(/\/$/, ''))
  const isRunningView = computed(
    () => pathname.value === capsulesHref && pageContext.value.urlParsed.search.view === 'running',
  )
  const activeHref = computed(() => (isRunningView.value ? runningHref : pathname.value))
  const activeSection = computed(() =>
    pathname.value.startsWith(`${capsulesHref}/`) ? capsules : sections.find(section => section.href === pathname.value),
  )
  const recent = computed(() => ({
    title: 'Recent workspaces',
    items: workspaces.value.map<NavigationItem>(({ capsuleId, name }) => ({
      label: name,
      icon: mdiCubeOutline,
      href: capsuleHref(capsuleId),
    })),
  }))

  watch(
    () => pageContext.value.user?.id,
    () => {
      workspaces.value = []
    },
    { flush: 'sync' },
  )

  function selectSection(section: Section): void {
    const restore = collapsed.value && section === activeSection.value
    collapsed.value = false
    if (!restore && section.href !== activeHref.value) {
      void navigate(section.href)
    }
  }

  function rememberWorkspace({ capsuleId, name }: Workspace): void {
    if (!pageContext.value.user || pathname.value !== capsuleHref(capsuleId)) {
      return
    }
    workspaces.value = [
      { capsuleId, name },
      ...workspaces.value.filter(workspace => workspace.capsuleId !== capsuleId),
    ].slice(0, recentLimit)
  }

  const navigation = {
    sections,
    activeSection,
    activeHref,
    collapsed,
    isRunningView,
    recent,
    selectSection,
    rememberWorkspace,
  }

  provide(navigationKey, navigation)
  return navigation
}

export function useQilnNavigation() {
  const navigation = inject(navigationKey)
  if (!navigation) {
    throw new Error('useQilnNavigation() requires a parent layout that calls provideQilnNavigation().')
  }
  return navigation
}
