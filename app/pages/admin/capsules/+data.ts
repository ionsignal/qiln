import { useTRPC } from '@/composables/useTRPC'
import type { PageContextClient, PageContextServer } from 'vike/types'
import type { CapsuleBlueprintManifest, CapsuleListOutput } from '@qiln/core/client'

export type Data = {
  capsules: CapsuleListOutput
  manifest: CapsuleBlueprintManifest | null
}

export async function data(pageContext: PageContextServer | PageContextClient): Promise<Data> {
  const trpc = useTRPC(pageContext)
  const [capsules, manifest] = await Promise.all([
    trpc.engine.capsule.list.query(),
    trpc.engine.blueprint.list.query().catch((error: unknown) => {
      console.error('[Qiln Admin] Blueprint catalog unavailable:', error)
      return null
    }),
  ])
  return {
    capsules,
    manifest,
  }
}
