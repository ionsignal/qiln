import { isTRPCClientError } from '@trpc/client'
import { render } from 'vike/abort'
import { z } from 'zod'
import { useTRPC } from '@/composables/useTRPC'
import { readCapsule } from './read'
import type { PageContextClient, PageContextServer } from 'vike/types'

export type Data = Awaited<ReturnType<typeof readCapsule>>

export async function data(pageContext: PageContextServer | PageContextClient): Promise<Data> {
  const capsuleId = z.uuid().safeParse(pageContext.routeParams?.capsuleId)
  if (!capsuleId.success) {
    throw render(404)
  }
  try {
    return await readCapsule(useTRPC(pageContext), capsuleId.data, pageContext.abortSignal)
  } catch (error: unknown) {
    pageContext.abortSignal.throwIfAborted()
    if (isTRPCClientError(error) && error.data?.code === 'NOT_FOUND') {
      throw render(404)
    }
    throw error
  }
}
