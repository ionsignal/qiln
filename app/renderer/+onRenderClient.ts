import { nextTick } from 'vue'
import { handleErrorExternal } from 'vike/client/router'
import { createApp } from '@/renderer/createApp'
import { getPageTitle } from '@/renderer/getPageTitle'
import type { PageContextClient } from 'vike/types'

const renderErrorInfo: ReadonlySet<string> = new Set([
  'render function',
  'https://vuejs.org/error-reference/#runtime-1',
])

let app: ReturnType<typeof createApp>
let shownPageContext: PageContextClient

/**
 * Vue catches render errors itself, so Vike never sees them. Vike logs forwarded
 * errors and ignores those from superseded pages or from the error page.
 */
function handleVueError(error: unknown, _instance: unknown, info: string): void {
  if (renderErrorInfo.has(info)) {
    void handleErrorExternal(error, { pageContext: shownPageContext })
  } else {
    console.error(error)
  }
}

const onRenderClient = async (pageContext: PageContextClient) => {
  shownPageContext = pageContext
  if (!app) {
    app = createApp(pageContext)
    app.config.errorHandler = handleVueError
    app.mount('#app')
  } else {
    app.changePage(pageContext)
  }
  await nextTick()
  document.title = getPageTitle(pageContext)
}

// https://vike.dev/onRenderClient
export { onRenderClient }
