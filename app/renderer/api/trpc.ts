import superjson from 'superjson'
import { createTRPCClient, createWSClient, httpBatchLink, routerType, splitLink, wsLink } from '@trpc/client'
import type { TRPCClient } from '@trpc/client'
import type { AppRouter } from '@server/trpc'

const transformer = superjson
const endpoint = '/trpc'

let socket: ReturnType<typeof createWSClient> | undefined
let client: TRPCClient<AppRouter> | undefined

/**
 * Browser-only client, created on first use so SSR never constructs it.
 * Subscriptions share one lazily opened WebSocket; queries and mutations are
 * batched over HTTP.
 */
export function browserClient(): TRPCClient<AppRouter> {
  if (client) {
    return client
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  socket = createWSClient({
    url: `${protocol}//${window.location.host}${endpoint}`,
    lazy: {
      enabled: true,
      closeMs: 5000,
    },
    keepAlive: {
      enabled: true,
      intervalMs: 30000,
      pongTimeoutMs: 5000,
    },
  })
  client = createTRPCClient({
    router: routerType<AppRouter>(),
    links: [
      splitLink({
        condition: operation => operation.type === 'subscription',
        true: wsLink({ client: socket, transformer }),
        false: httpBatchLink({ url: endpoint, transformer }),
      }),
    ],
  })
  return client
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    socket?.close()
  })
}
