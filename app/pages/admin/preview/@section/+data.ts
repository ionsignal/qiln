import { render } from 'vike/abort'
import { getPreview } from '@/composables/useQilnNavigation'
import type { PageContextClient, PageContextServer } from 'vike/types'

export type Data = ReturnType<typeof data>

export function data(pageContext: PageContextServer | PageContextClient) {
  const preview = getPreview(pageContext.routeParams?.section)
  if (!preview) {
    throw render(404)
  }
  return preview
}
