import { z } from 'zod'
import { CapsuleOperationDetailSchema, CapsuleOperationPageSchema } from '../../../schemas/capsule/operations'
import { CapsuleDetailSchema, CapsuleListOutputSchema } from '../../../schemas/capsule/read'
import { TargetOwnerSchema, TargetType } from '../targets'
import { defineCapsuleCommand } from '../definitions'
import type { input, output } from 'zod'
import type { CapsuleCommandDefinition } from '../definitions'

const CAPSULE_READ_TIMEOUT_MS = 15_000

/**
 * Worker-authoritative capsule projections from durable lifecycle, runtime,
 * operation, preview, and pinned provenance evidence.
 *
 * The authenticated publisher derives the owner target. Payload validation
 * checks contract shape, not publisher identity or resource authorization.
 */
export const CapsuleReadCommandName = {
  CAPSULE_LIST: 'capsule.list',
  CAPSULE_DETAIL: 'capsule.detail',
  CAPSULE_OPERATIONS_LIST: 'capsule.operations.list',
  CAPSULE_OPERATION_DETAIL: 'capsule.operation.detail',
} as const

export type CapsuleReadCommandName = (typeof CapsuleReadCommandName)[keyof typeof CapsuleReadCommandName]

export const CapsuleReadCommandNameValues = [
  CapsuleReadCommandName.CAPSULE_LIST,
  CapsuleReadCommandName.CAPSULE_DETAIL,
  CapsuleReadCommandName.CAPSULE_OPERATIONS_LIST,
  CapsuleReadCommandName.CAPSULE_OPERATION_DETAIL,
] as const

export const CapsuleListInputSchema = z
  .object({
    target: TargetOwnerSchema,
  })
  .strict()

export const CapsuleListCommandOutputSchema = CapsuleListOutputSchema

export type CapsuleListInput = input<typeof CapsuleListInputSchema>
export type CapsuleList = output<typeof CapsuleListInputSchema>
export type CapsuleListCommandOutput = output<typeof CapsuleListCommandOutputSchema>

export const CapsuleDetailInputSchema = z
  .object({
    target: TargetOwnerSchema,
    capsuleId: z.uuid(),
  })
  .strict()

export const CapsuleDetailOutputSchema = CapsuleDetailSchema

export type CapsuleDetailInput = input<typeof CapsuleDetailInputSchema>
export type CapsuleDetailRequest = output<typeof CapsuleDetailInputSchema>
export type CapsuleDetailOutput = output<typeof CapsuleDetailOutputSchema>

export const CapsuleOperationsListInputSchema = z
  .object({
    target: TargetOwnerSchema,
    capsuleId: z.uuid(),
    limit: z.number().int().min(1).max(100).default(25),
    cursor: z.uuid().optional(),
  })
  .strict()

export const CapsuleOperationsListOutputSchema = CapsuleOperationPageSchema

export type CapsuleOperationsListInput = input<typeof CapsuleOperationsListInputSchema>
export type CapsuleOperationsList = output<typeof CapsuleOperationsListInputSchema>
export type CapsuleOperationsListOutput = output<typeof CapsuleOperationsListOutputSchema>

export const CapsuleOperationDetailInputSchema = z
  .object({
    target: TargetOwnerSchema,
    operationId: z.uuid(),
  })
  .strict()

export const CapsuleOperationDetailOutputSchema = CapsuleOperationDetailSchema

export type CapsuleOperationDetailInput = input<typeof CapsuleOperationDetailInputSchema>
export type CapsuleOperationDetailRequest = output<typeof CapsuleOperationDetailInputSchema>
export type CapsuleOperationDetailOutput = output<typeof CapsuleOperationDetailOutputSchema>

const target = {
  type: TargetType.OWNER,
  resolve(payload: { target: CapsuleList['target'] }) {
    return payload.target
  },
}

export const CapsuleReadCommandDefinitions = {
  [CapsuleReadCommandName.CAPSULE_LIST]: defineCapsuleCommand({
    kind: 'capsule.command',
    name: CapsuleReadCommandName.CAPSULE_LIST,
    inputSchema: CapsuleListInputSchema,
    outputSchema: CapsuleListCommandOutputSchema,
    timeoutMs: CAPSULE_READ_TIMEOUT_MS,
    target,
  }),
  [CapsuleReadCommandName.CAPSULE_DETAIL]: defineCapsuleCommand({
    kind: 'capsule.command',
    name: CapsuleReadCommandName.CAPSULE_DETAIL,
    inputSchema: CapsuleDetailInputSchema,
    outputSchema: CapsuleDetailOutputSchema,
    timeoutMs: CAPSULE_READ_TIMEOUT_MS,
    target,
  }),
  [CapsuleReadCommandName.CAPSULE_OPERATIONS_LIST]: defineCapsuleCommand({
    kind: 'capsule.command',
    name: CapsuleReadCommandName.CAPSULE_OPERATIONS_LIST,
    inputSchema: CapsuleOperationsListInputSchema,
    outputSchema: CapsuleOperationsListOutputSchema,
    timeoutMs: CAPSULE_READ_TIMEOUT_MS,
    target,
  }),
  [CapsuleReadCommandName.CAPSULE_OPERATION_DETAIL]: defineCapsuleCommand({
    kind: 'capsule.command',
    name: CapsuleReadCommandName.CAPSULE_OPERATION_DETAIL,
    inputSchema: CapsuleOperationDetailInputSchema,
    outputSchema: CapsuleOperationDetailOutputSchema,
    timeoutMs: CAPSULE_READ_TIMEOUT_MS,
    target,
  }),
} as const satisfies Record<CapsuleReadCommandName, CapsuleCommandDefinition>
