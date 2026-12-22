import { z } from 'zod'

/**
 * Browser-facing capsule synchronization stream.
 *
 * Messages are invalidation hints, never state, and are separate from Worker
 * domain events. `resync` means the stream is live and earlier hints may have
 * been missed, so subscribers refetch authoritative state. `interrupted` means
 * hints may currently be lost; a `resync` follows recovery. `invalidate`
 * carries only the capsule identity needed to judge relevance, and
 * `invalidate_step` additionally names the operation whose step progress
 * changed.
 */
export const CapsuleStreamMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('invalidate'), capsuleId: z.uuid() }).strict(),
  z.object({ type: z.literal('invalidate_step'), capsuleId: z.uuid(), operationId: z.uuid() }).strict(),
  z.object({ type: z.literal('resync') }).strict(),
  z.object({ type: z.literal('interrupted') }).strict(),
])

export type CapsuleStreamMessage = z.infer<typeof CapsuleStreamMessageSchema>
export type CapsuleInvalidation = Extract<CapsuleStreamMessage, { type: 'invalidate' }>
export type CapsuleStepInvalidation = Extract<CapsuleStreamMessage, { type: 'invalidate_step' }>
