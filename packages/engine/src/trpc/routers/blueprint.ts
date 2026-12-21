import { CapsuleBlueprintManifestSchema } from '@qiln/core/server'
import { router, protectedProcedure } from '../init'
import { execute } from '../utils'

export const blueprintRouter = router({
  /**
   * Fetches the worker-authoritative capsule blueprint manifest.
   */
  list: protectedProcedure
    .output(CapsuleBlueprintManifestSchema)
    .query(({ ctx }) => execute(() => ctx.engine.blueprint.list())),
})
