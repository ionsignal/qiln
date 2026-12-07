import { z } from 'zod'
import { CapsuleActorReferenceSchema } from '../../../schemas/capsule/actor'
import {
  CapsuleDestroyOptionsSchema,
  CapsuleDestroyReceiptSchema,
  CapsuleOperationIdempotencyKeySchema,
} from '../../../schemas/capsule/operations'
import { TargetOwnerSchema, TargetType } from '../targets'
import { defineCapsuleCommand } from '../definitions'
import type { input, output } from 'zod'
import type { CapsuleCommandDefinition } from '../definitions'

const CAPSULE_DESTROY_ACCEPTANCE_TIMEOUT_MS = 15_000

export const CapsuleDestroyCommandName = {
  CAPSULE_DESTROY: 'capsule.destroy',
} as const

export type CapsuleDestroyCommandName = (typeof CapsuleDestroyCommandName)[keyof typeof CapsuleDestroyCommandName]

export const CapsuleDestroyCommandNameValues = [CapsuleDestroyCommandName.CAPSULE_DESTROY] as const

/**
 * Owner-targeted destroy identity.
 *
 * The actor is supplied by a trusted server-side publisher rather than browser
 * input.
 */
const CapsuleDestroyCommandBaseSchema = z
  .object({
    target: TargetOwnerSchema,
    actor: CapsuleActorReferenceSchema,
    capsuleId: z.uuid(),
    idempotencyKey: CapsuleOperationIdempotencyKeySchema,
  })
  .strict()

export const CapsuleDestroyOperationInputSchema = z.discriminatedUnion('force', [
  CapsuleDestroyCommandBaseSchema.extend(CapsuleDestroyOptionsSchema.options[0].shape).strict(),
  CapsuleDestroyCommandBaseSchema.extend(CapsuleDestroyOptionsSchema.options[1].shape).strict(),
])

export const CapsuleDestroyOperationOutputSchema = CapsuleDestroyReceiptSchema

export type CapsuleDestroyOperationInput = input<typeof CapsuleDestroyOperationInputSchema>
export type CapsuleDestroyOperation = output<typeof CapsuleDestroyOperationInputSchema>
export type CapsuleDestroyOperationOutput = output<typeof CapsuleDestroyOperationOutputSchema>

export const CapsuleDestroyCommandDefinitions = {
  [CapsuleDestroyCommandName.CAPSULE_DESTROY]: defineCapsuleCommand({
    kind: 'capsule.command',
    name: CapsuleDestroyCommandName.CAPSULE_DESTROY,
    inputSchema: CapsuleDestroyOperationInputSchema,
    outputSchema: CapsuleDestroyOperationOutputSchema,
    timeoutMs: CAPSULE_DESTROY_ACCEPTANCE_TIMEOUT_MS,
    target: {
      type: TargetType.OWNER,
      resolve(payload: CapsuleDestroyOperation) {
        return payload.target
      },
    },
  }),
} as const satisfies Record<CapsuleDestroyCommandName, CapsuleCommandDefinition>
