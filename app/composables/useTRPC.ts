import { browserClient } from '@/renderer/api/trpc'
import type { TRPCClient } from '@trpc/client'
import type { PageContextServer } from 'vike/types'
import type { AppRouter } from '@server/trpc'

/**
 * One typed client for SSR and CSR. SSR uses the request-scoped in-process
 * client; the browser uses the shared HTTP and WebSocket client.
 */
export function useTRPC(pageContext: Vike.PageContext): TRPCClient<AppRouter> {
  return import.meta.env.SSR ? (pageContext as PageContextServer).trpc : browserClient()
}
