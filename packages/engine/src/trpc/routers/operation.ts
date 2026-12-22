import {
  CapsuleOperationDetailInputSchema,
  CapsuleOperationDetailSchema,
  CapsuleOperationPageSchema,
  CapsuleOperationsListInputSchema,
} from '@qiln/core/server'
import { execute } from '../utils'
import { protectedProcedure, router } from '../init'

/**
 * Owner-scoped inspection of the durable operation ledger. The operation
 * status is authoritative; steps are accounting records only.
 */
export const operationRouter = router({
  list: protectedProcedure
    .input(CapsuleOperationsListInputSchema.omit({ target: true }))
    .output(CapsuleOperationPageSchema)
    .query(({ ctx, input }) => execute(() => ctx.engine.operation.list(ctx.user.id, input))),

  detail: protectedProcedure
    .input(CapsuleOperationDetailInputSchema.omit({ target: true }))
    .output(CapsuleOperationDetailSchema)
    .query(({ ctx, input }) => execute(() => ctx.engine.operation.detail(ctx.user.id, input.operationId))),
})
