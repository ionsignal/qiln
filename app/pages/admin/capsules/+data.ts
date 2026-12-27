import { useTRPC } from '@/composables/useTRPC'
import type { PageContextClient, PageContextServer } from 'vike/types'
import type { CapsuleBlueprintManifest, CapsuleListOutput } from '@qiln/core/client'

export type Data = {
  capsules: CapsuleListOutput
  manifest: CapsuleBlueprintManifest | null
}

export async function data(pageContext: PageContextServer | PageContextClient): Promise<Data> {
  const trpc = useTRPC(pageContext)
  const { abortSignal: signal } = pageContext
  const [capsules, manifest] = await Promise.all([
    trpc.engine.capsule.list.query(undefined, { signal }),
    trpc.engine.blueprint.list.query(undefined, { signal }).catch((error: unknown) => {
      signal.throwIfAborted()
      console.error('[Qiln Admin] Blueprint catalog unavailable:', error)
      return null
    }),
  ])
  return {
    capsules,
    manifest,
  }
}
