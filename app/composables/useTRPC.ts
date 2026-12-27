import { browserClient } from '@/renderer/api/trpc'
import type { TRPCClient } from '@trpc/client'
import type { PageContext } from 'vike/types'
import type { AppRouter } from '@server/trpc'

/**
 * One typed client for SSR and CSR. SSR uses the request-scoped in-process
 * client; the browser uses the shared HTTP and WebSocket client.
 */
export function useTRPC(pageContext: PageContext): TRPCClient<AppRouter> {
  return pageContext.isClientSide ? browserClient() : pageContext.trpc
}
