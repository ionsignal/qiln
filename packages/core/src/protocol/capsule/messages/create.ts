import { z } from 'zod'
import {
  CapsuleBlueprintDigestSchema,
  CapsuleBlueprintIdentifierSchema,
  DEFAULT_CAPSULE_BLUEPRINT_NAME,
} from '../../../schemas/blueprint'
import { CapsuleActorReferenceSchema } from '../../../schemas/capsule/actor'
import { CapsuleCreateReceiptSchema, CapsuleOperationIdempotencyKeySchema } from '../../../schemas/capsule/operations'
import { CapsuleNameSchema } from '../../../schemas/capsule/state'
import { TargetOwnerSchema, TargetType } from '../targets'
import { defineCapsuleCommand } from '../definitions'
import type { input, output } from 'zod'
import type { CapsuleCommandDefinition } from '../definitions'

const CAPSULE_CREATE_ACCEPTANCE_TIMEOUT_MS = 15_000

/**
 * Creates a durable capsule from a reviewed Blueprint, or forks one from a
 * committed snapshot.
 *
 * Both commands return only after durable operation acceptance. Provider
 * provisioning continues under the Worker operation supervisor. A fork is a
 * create operation whose volume sources come from the snapshot's provider
 * references, so it returns the create receipt.
 *
 * Actor provenance must be derived by the authenticated command publisher. It
 * is validated by the channel and persisted by the Worker during acceptance.
 */
export const CapsuleCreateCommandName = {
  CAPSULE_CREATE: 'capsule.create',
  CAPSULE_FORK: 'capsule.fork',
} as const

export type CapsuleCreateCommandName = (typeof CapsuleCreateCommandName)[keyof typeof CapsuleCreateCommandName]

export const CapsuleCreateCommandNameValues = [
  CapsuleCreateCommandName.CAPSULE_CREATE,
  CapsuleCreateCommandName.CAPSULE_FORK,
] as const

export const CapsuleCreateInputSchema = z
  .object({
    target: TargetOwnerSchema,
    actor: CapsuleActorReferenceSchema,
    name: CapsuleNameSchema,
    idempotencyKey: CapsuleOperationIdempotencyKeySchema,
    blueprintName: CapsuleBlueprintIdentifierSchema.default(DEFAULT_CAPSULE_BLUEPRINT_NAME),
    blueprintDigest: CapsuleBlueprintDigestSchema,
    cpu: z.string().trim().min(1, 'CPU limit cannot be empty.').default('4'),
    memory: z.string().trim().min(1, 'Memory limit cannot be empty.').default('4GB'),
  })
  .strict()

export const CapsuleCreateOutputSchema = CapsuleCreateReceiptSchema

export type CapsuleCreateInput = input<typeof CapsuleCreateInputSchema>
export type CapsuleCreate = output<typeof CapsuleCreateInputSchema>
export type CapsuleCreateOutput = output<typeof CapsuleCreateOutputSchema>

/**
 * The target owns the new capsule. The Worker proves the snapshot belongs to a
 * capsule of that owner. Blueprint, rootfs, and sizing are inherited.
 */
export const CapsuleForkInputSchema = z
  .object({
    target: TargetOwnerSchema,
    actor: CapsuleActorReferenceSchema,
    snapshotId: z.uuid(),
    name: CapsuleNameSchema,
    idempotencyKey: CapsuleOperationIdempotencyKeySchema,
  })
  .strict()

export const CapsuleForkOutputSchema = CapsuleCreateReceiptSchema

export type CapsuleForkInput = input<typeof CapsuleForkInputSchema>
export type CapsuleFork = output<typeof CapsuleForkInputSchema>
export type CapsuleForkOutput = output<typeof CapsuleForkOutputSchema>

export const CapsuleCreateCommandDefinitions = {
  [CapsuleCreateCommandName.CAPSULE_CREATE]: defineCapsuleCommand({
    kind: 'capsule.command',
    name: CapsuleCreateCommandName.CAPSULE_CREATE,
    inputSchema: CapsuleCreateInputSchema,
    outputSchema: CapsuleCreateOutputSchema,
    timeoutMs: CAPSULE_CREATE_ACCEPTANCE_TIMEOUT_MS,
    target: {
      type: TargetType.OWNER,
      resolve(payload: CapsuleCreate) {
        return payload.target
      },
    },
  }),
  [CapsuleCreateCommandName.CAPSULE_FORK]: defineCapsuleCommand({
    kind: 'capsule.command',
    name: CapsuleCreateCommandName.CAPSULE_FORK,
    inputSchema: CapsuleForkInputSchema,
    outputSchema: CapsuleForkOutputSchema,
    timeoutMs: CAPSULE_CREATE_ACCEPTANCE_TIMEOUT_MS,
    target: {
      type: TargetType.OWNER,
      resolve(payload: CapsuleFork) {
        return payload.target
      },
    },
  }),
} as const satisfies Record<CapsuleCreateCommandName, CapsuleCommandDefinition>
