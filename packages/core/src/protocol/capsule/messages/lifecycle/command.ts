import { z } from 'zod'
import { CapsuleActorReferenceSchema } from '../../../../schemas/capsule/actor'
import {
  CapsuleDestroyOptionsSchema,
  CapsuleDestroyReceiptSchema,
  CapsuleOperationIdempotencyKeySchema,
} from '../../../../schemas/capsule/operations'
import { TargetOwnerSchema, TargetType } from '../../targets'
import { defineCapsuleCommand } from '../../definitions'
import type { input, output } from 'zod'
import type { CapsuleCommandDefinition } from '../../definitions'

const CAPSULE_LIFECYCLE_ACCEPTANCE_TIMEOUT_MS = 15_000

export const CapsuleLifecycleCommandName = {
  CAPSULE_DESTROY: 'capsule.destroy',
} as const

export type CapsuleLifecycleCommandName = (typeof CapsuleLifecycleCommandName)[keyof typeof CapsuleLifecycleCommandName]

export const CapsuleLifecycleCommandNameValues = [CapsuleLifecycleCommandName.CAPSULE_DESTROY] as const

/**
 * Owner-targeted lifecycle mutation identity.
 *
 * The actor is supplied by a trusted server-side publisher rather than browser
 * input.
 */
const CapsuleLifecycleCommandInputSchema = z
  .object({
    target: TargetOwnerSchema,
    actor: CapsuleActorReferenceSchema,
    capsuleId: z.uuid(),
    idempotencyKey: CapsuleOperationIdempotencyKeySchema,
  })
  .strict()

export const CapsuleDestroyOperationInputSchema = z.discriminatedUnion('force', [
  CapsuleLifecycleCommandInputSchema.extend(CapsuleDestroyOptionsSchema.options[0].shape).strict(),
  CapsuleLifecycleCommandInputSchema.extend(CapsuleDestroyOptionsSchema.options[1].shape).strict(),
])

export const CapsuleDestroyOperationOutputSchema = CapsuleDestroyReceiptSchema

export type CapsuleDestroyOperationInput = input<typeof CapsuleDestroyOperationInputSchema>
export type CapsuleDestroyOperation = output<typeof CapsuleDestroyOperationInputSchema>
export type CapsuleDestroyOperationOutput = output<typeof CapsuleDestroyOperationOutputSchema>

export const CapsuleLifecycleCommandDefinitions = {
  [CapsuleLifecycleCommandName.CAPSULE_DESTROY]: defineCapsuleCommand({
    kind: 'capsule.command',
    name: CapsuleLifecycleCommandName.CAPSULE_DESTROY,
    inputSchema: CapsuleDestroyOperationInputSchema,
    outputSchema: CapsuleDestroyOperationOutputSchema,
    timeoutMs: CAPSULE_LIFECYCLE_ACCEPTANCE_TIMEOUT_MS,
    target: {
      type: TargetType.OWNER,
      resolve(payload: CapsuleDestroyOperation) {
        return payload.target
      },
    },
  }),
} as const satisfies Record<CapsuleLifecycleCommandName, CapsuleCommandDefinition>
