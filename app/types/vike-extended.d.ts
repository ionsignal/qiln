import type { PageContext as ResolvedPageContext } from 'vike/types'
import type { Component } from 'vue'
import type { TRPCClient } from '@trpc/client'
import type { AppRouter } from '@server/trpc'
import type { AuthenticatedUser } from '@/types/entities'

// https://vike.dev/meta#typescript
declare global {
  namespace Vike {
    interface Config {
      Layout?: Component
      title?: string | ((pageContext: ResolvedPageContext) => string)
      description?: string | ((pageContext: ResolvedPageContext) => string)
    }
    // Shared Context (Client & Server)
    interface PageContext {
      Page: Component
      user: AuthenticatedUser | null
    }
    // Server-Side Context
    interface PageContextServer {
      trpc: TRPCClient<AppRouter>
    }
  }
}
