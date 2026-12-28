import { z } from 'zod'
import {
  CapsuleOperationStatusSchema,
  CapsuleOperationStepStatusSchema,
  CapsuleOperationTypeSchema,
} from '../../../schemas/capsule/operations'
import { TargetOwnerSchema, TargetType } from '../targets'
import { defineCapsuleEvent } from '../definitions'
import type { CapsuleEventDefinition } from '../definitions'

export const CapsuleOperationEventName = {
  OPERATION_CHANGED: 'capsule.operation.changed',
  OPERATION_STEP_CHANGED: 'capsule.operation.step.changed',
  OPERATION_PROGRESS_CHANGED: 'capsule.operation.progress.changed',
} as const

export type CapsuleOperationEventName = (typeof CapsuleOperationEventName)[keyof typeof CapsuleOperationEventName]

export const CapsuleOperationEventNameValues = [
  CapsuleOperationEventName.OPERATION_CHANGED,
  CapsuleOperationEventName.OPERATION_STEP_CHANGED,
  CapsuleOperationEventName.OPERATION_PROGRESS_CHANGED,
] as const

export const CapsuleOperationChangedEventSchema = z
  .object({
    type: z.literal(CapsuleOperationEventName.OPERATION_CHANGED),
    target: TargetOwnerSchema,
    operationId: z.uuid(),
    operationType: CapsuleOperationTypeSchema,
    operationStatus: CapsuleOperationStatusSchema,
    capsuleId: z.uuid(),
  })
  .strict()

export const CapsuleOperationStepChangedEventSchema = z
  .object({
    type: z.literal(CapsuleOperationEventName.OPERATION_STEP_CHANGED),
    target: TargetOwnerSchema,
    capsuleId: z.uuid(),
    operationId: z.uuid(),
    stepKey: z.string().min(1),
    stepStatus: CapsuleOperationStepStatusSchema,
  })
  .strict()

export const CapsuleOperationProgressChangedEventSchema = z
  .object({
    type: z.literal(CapsuleOperationEventName.OPERATION_PROGRESS_CHANGED),
    target: TargetOwnerSchema,
    capsuleId: z.uuid(),
    operationId: z.uuid(),
  })
  .strict()

export type CapsuleOperationChangedEvent = z.infer<typeof CapsuleOperationChangedEventSchema>
export type CapsuleOperationStepChangedEvent = z.infer<typeof CapsuleOperationStepChangedEventSchema>
export type CapsuleOperationProgressChangedEvent = z.infer<typeof CapsuleOperationProgressChangedEventSchema>

export const CapsuleOperationEventSchemas = [
  CapsuleOperationChangedEventSchema,
  CapsuleOperationStepChangedEventSchema,
  CapsuleOperationProgressChangedEventSchema,
] as const

export const CapsuleOperationEventDefinitions = {
  [CapsuleOperationEventName.OPERATION_CHANGED]: defineCapsuleEvent({
    kind: 'capsule.event',
    name: CapsuleOperationEventName.OPERATION_CHANGED,
    schema: CapsuleOperationChangedEventSchema,
    target: {
      type: TargetType.OWNER,
      resolve(payload: CapsuleOperationChangedEvent) {
        return payload.target
      },
    },
  }),
  [CapsuleOperationEventName.OPERATION_STEP_CHANGED]: defineCapsuleEvent({
    kind: 'capsule.event',
    name: CapsuleOperationEventName.OPERATION_STEP_CHANGED,
    schema: CapsuleOperationStepChangedEventSchema,
    target: {
      type: TargetType.OWNER,
      resolve(payload: CapsuleOperationStepChangedEvent) {
        return payload.target
      },
    },
  }),
  [CapsuleOperationEventName.OPERATION_PROGRESS_CHANGED]: defineCapsuleEvent({
    kind: 'capsule.event',
    name: CapsuleOperationEventName.OPERATION_PROGRESS_CHANGED,
    schema: CapsuleOperationProgressChangedEventSchema,
    target: {
      type: TargetType.OWNER,
      resolve(payload: CapsuleOperationProgressChangedEvent) {
        return payload.target
      },
    },
  }),
} as const satisfies Record<CapsuleOperationEventName, CapsuleEventDefinition>
