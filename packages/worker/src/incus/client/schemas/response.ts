import { z } from 'zod'

const terminalStatuses = new Map<number, string>([
  [200, 'Success'],
  [400, 'Failure'],
  [401, 'Cancelled'],
])

/**
 * One Incus operation record. Operation-specific `metadata` is retained so
 * terminal observations can carry results such as an execution exit status.
 */
export const IncusOperationSchema = z
  .object({
    id: z.uuid(),
    class: z.string(),
    description: z.string(),
    created_at: z.string(),
    updated_at: z.string(),
    status: z.string(),
    status_code: z.int(),
    err: z.string().optional(),
    metadata: z.record(z.string(), z.unknown()).nullish(),
  })
  .refine(operation => {
    const status = terminalStatuses.get(operation.status_code)
    return status === undefined || (operation.status === status && (operation.status_code !== 200 || !operation.err))
  }, 'Incus operation terminal status is contradictory.')

/**
 * Incus uses a universal envelope for all API responses. Reject contradictory
 * evidence instead of stripping an error or operation from a success response.
 */
export const IncusResponseSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('sync'),
    status: z.literal('Success'),
    status_code: z.literal(200),
    metadata: z.unknown(),
    operation: z.literal('').optional(),
    error: z.literal('').optional(),
    error_code: z.literal(0).optional(),
  }),
  z.object({
    type: z.literal('async'),
    status: z.string().min(1),
    status_code: z.literal(100),
    operation: z.string().min(1),
    metadata: IncusOperationSchema,
    error: z.literal('').optional(),
    error_code: z.literal(0).optional(),
  }),
  z.object({
    type: z.literal('error'),
    error: z.string().min(1),
    error_code: z.int().min(400).max(599),
    operation: z.literal('').optional(),
    status_code: z.literal(0).optional(),
  }),
])

/**
 * Operation events are validated only as envelopes. The operation tracker owns
 * validation of the forwarded operation record.
 */
export const IncusEventSchema = z.object({
  type: z.literal('operation'),
  metadata: z.unknown(),
})

/**
 * Incus operation status codes that conclusively represent a terminal provider
 * outcome. Nonterminal statuses remain pending and continue through event
 * observation or HTTP reconciliation.
 */
export const INCUS_FINAL: ReadonlySet<number> = new Set(terminalStatuses.keys())

export type IncusResponse = z.infer<typeof IncusResponseSchema>
export type IncusOperation = z.infer<typeof IncusOperationSchema>
export type IncusEvent = z.infer<typeof IncusEventSchema>
