import { computed, createSSRApp, h, shallowRef } from 'vue'
import { setPageContext } from '@/composables/usePageContext'
import { setData } from '@/composables/useData'
import type { PageContext, PageContextClient } from 'vike/types'

function createApp(pageContext: PageContext) {
  const pageContextRef = shallowRef(pageContext)
  const RootComponent = () => {
    const { config, Page } = pageContextRef.value
    const { Layout } = config
    if (!Layout) {
      throw new Error('No layout is configured for this page.')
    }
    return h(Layout, null, () => h(Page))
  }
  // create ssr vue app
  const app = createSSRApp(RootComponent)
  setPageContext(app, pageContextRef)
  setData(app, computed(() => pageContextRef.value.data))
  // app.changePage() is called upon navigation
  return Object.assign(app, {
    changePage: (newPageContext: PageContextClient) => {
      pageContextRef.value = newPageContext
    },
  })
}

export { createApp }
