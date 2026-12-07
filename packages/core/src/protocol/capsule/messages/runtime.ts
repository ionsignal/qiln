import { z } from 'zod'
import { CapsuleActorReferenceSchema } from '../../../schemas/capsule/actor'
import {
  CapsuleOperationIdempotencyKeySchema,
  CapsuleStartReceiptSchema,
  CapsuleStopReceiptSchema,
} from '../../../schemas/capsule/operations'
import { TargetOwnerSchema, TargetType } from '../targets'
import { defineCapsuleCommand } from '../definitions'
import type { input, output } from 'zod'
import type { CapsuleCommandDefinition } from '../definitions'

const CAPSULE_RUNTIME_ACCEPTANCE_TIMEOUT_MS = 15_000

/**
 * Runtime commands expose durable start and stop submission for one existing
 * capsule. Receipts prove acceptance or replay, not completed runtime
 * coordination.
 */
export const CapsuleRuntimeCommandName = {
  CAPSULE_START: 'capsule.start',
  CAPSULE_STOP: 'capsule.stop',
} as const

export type CapsuleRuntimeCommandName = (typeof CapsuleRuntimeCommandName)[keyof typeof CapsuleRuntimeCommandName]

export const CapsuleRuntimeCommandNameValues = [
  CapsuleRuntimeCommandName.CAPSULE_START,
  CapsuleRuntimeCommandName.CAPSULE_STOP,
] as const

/**
 * Exact owner-scoped capsule mutation identity.
 *
 * Actor provenance must come from the authenticated publisher. The Worker
 * persists the supplied idempotency key and resolves the capsule by UUID.
 */
export const CapsuleRuntimeCommandBaseSchema = z
  .object({
    target: TargetOwnerSchema,
    actor: CapsuleActorReferenceSchema,
    capsuleId: z.uuid(),
    idempotencyKey: CapsuleOperationIdempotencyKeySchema,
  })
  .strict()

export const CapsuleStartInputSchema = CapsuleRuntimeCommandBaseSchema
export const CapsuleStartOutputSchema = CapsuleStartReceiptSchema

export type CapsuleStartInput = input<typeof CapsuleStartInputSchema>
export type CapsuleStart = output<typeof CapsuleStartInputSchema>
export type CapsuleStartOutput = output<typeof CapsuleStartOutputSchema>

export const CapsuleStopInputSchema = CapsuleRuntimeCommandBaseSchema
export const CapsuleStopOutputSchema = CapsuleStopReceiptSchema

export type CapsuleStopInput = input<typeof CapsuleStopInputSchema>
export type CapsuleStop = output<typeof CapsuleStopInputSchema>
export type CapsuleStopOutput = output<typeof CapsuleStopOutputSchema>

const target = {
  type: TargetType.OWNER,
  resolve(payload: CapsuleStart) {
    return payload.target
  },
}

export const CapsuleRuntimeCommandDefinitions = {
  [CapsuleRuntimeCommandName.CAPSULE_START]: defineCapsuleCommand({
    kind: 'capsule.command',
    name: CapsuleRuntimeCommandName.CAPSULE_START,
    inputSchema: CapsuleStartInputSchema,
    outputSchema: CapsuleStartOutputSchema,
    timeoutMs: CAPSULE_RUNTIME_ACCEPTANCE_TIMEOUT_MS,
    target,
  }),
  [CapsuleRuntimeCommandName.CAPSULE_STOP]: defineCapsuleCommand({
    kind: 'capsule.command',
    name: CapsuleRuntimeCommandName.CAPSULE_STOP,
    inputSchema: CapsuleStopInputSchema,
    outputSchema: CapsuleStopOutputSchema,
    timeoutMs: CAPSULE_RUNTIME_ACCEPTANCE_TIMEOUT_MS,
    target,
  }),
} as const satisfies Record<CapsuleRuntimeCommandName, CapsuleCommandDefinition>
