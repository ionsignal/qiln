import { z } from 'zod'
import { CapsuleBlueprintIdentifierSchema } from '../../../schemas/blueprint/provision'
import { CapsuleBranchPreviewStatusSchema } from '../../../schemas/capsule/preview'
import { TargetOwnerSchema, TargetType } from '../targets'
import { defineCapsuleEvent } from '../definitions'
import type { CapsuleEventDefinition } from '../definitions'

export const CapsulePreviewEventName = {
  PREVIEW_CHANGED: 'capsule.preview.changed',
} as const

export type CapsulePreviewEventName = (typeof CapsulePreviewEventName)[keyof typeof CapsulePreviewEventName]

export const CapsulePreviewEventNameValues = [CapsulePreviewEventName.PREVIEW_CHANGED] as const

export const CapsulePreviewChangedEventSchema = z
  .object({
    type: z.literal(CapsulePreviewEventName.PREVIEW_CHANGED),
    target: TargetOwnerSchema,
    previewId: z.uuid(),
    capsuleId: z.uuid(),
    branchId: z.uuid(),
    applicationName: CapsuleBlueprintIdentifierSchema,
    status: CapsuleBranchPreviewStatusSchema,
  })
  .strict()

export type CapsulePreviewChangedEvent = z.infer<typeof CapsulePreviewChangedEventSchema>

export const CapsulePreviewEventSchemas = [CapsulePreviewChangedEventSchema] as const

export const CapsulePreviewEventDefinitions = {
  [CapsulePreviewEventName.PREVIEW_CHANGED]: defineCapsuleEvent({
    kind: 'capsule.event',
    name: CapsulePreviewEventName.PREVIEW_CHANGED,
    schema: CapsulePreviewChangedEventSchema,
    target: {
      type: TargetType.OWNER,
      resolve(payload: CapsulePreviewChangedEvent) {
        return payload.target
      },
    },
  }),
} as const satisfies Record<CapsulePreviewEventName, CapsuleEventDefinition>
