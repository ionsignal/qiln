import type { PageContext } from 'vike/types'

function getPageTitle(pageContext: PageContext): string {
  const { data } = pageContext
  if (typeof data === 'object' && data !== null && 'title' in data && typeof data.title === 'string') {
    return data.title
  }
  const { title = 'Qiln' } = pageContext.config
  return typeof title === 'function' ? title(pageContext) : title
}

export { getPageTitle }
