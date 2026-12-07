import { z } from 'zod'
import { CapsuleStateSchema } from '../../../schemas/capsule/state'
import { TargetOwnerSchema, TargetType } from '../targets'
import { defineCapsuleEvent } from '../definitions'
import type { CapsuleEventDefinition } from '../definitions'

/**
 * State events publish committed capsule changes, covering lifecycle and
 * runtime. Consumers must refetch authoritative state after receiving one.
 */
export const CapsuleStateEventName = {
  STATE_CHANGED: 'capsule.state.changed',
} as const

export type CapsuleStateEventName = (typeof CapsuleStateEventName)[keyof typeof CapsuleStateEventName]

export const CapsuleStateEventNameValues = [CapsuleStateEventName.STATE_CHANGED] as const

export const CapsuleStateChangedEventSchema = z
  .object({
    type: z.literal(CapsuleStateEventName.STATE_CHANGED),
    target: TargetOwnerSchema,
    ...CapsuleStateSchema.shape,
  })
  .strict()

export type CapsuleStateChangedEvent = z.infer<typeof CapsuleStateChangedEventSchema>

export const CapsuleStateEventSchemas = [CapsuleStateChangedEventSchema] as const

export const CapsuleStateEventDefinitions = {
  [CapsuleStateEventName.STATE_CHANGED]: defineCapsuleEvent({
    kind: 'capsule.event',
    name: CapsuleStateEventName.STATE_CHANGED,
    schema: CapsuleStateChangedEventSchema,
    target: {
      type: TargetType.OWNER,
      resolve(payload: CapsuleStateChangedEvent) {
        return payload.target
      },
    },
  }),
} as const satisfies Record<CapsuleStateEventName, CapsuleEventDefinition>
