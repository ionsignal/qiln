import { z } from 'zod'

/**
 * Durable principal types that may author capsule operations.
 *
 * Only users author operations today. Agent authorship is deferred; when it
 * returns it needs a new enum value, a destroy-force policy for agent actors,
 * and a credential design. Owner identity and actor identity remain distinct:
 * the owner controls the capsule aggregate, while the actor identifies the
 * principal that requested one durable mutation.
 */
export const CapsuleActorType = {
  USER: 'user',
} as const

export type CapsuleActorTypeValue = (typeof CapsuleActorType)[keyof typeof CapsuleActorType]
export const CapsuleActorTypeValues = [CapsuleActorType.USER] as const
export const CapsuleActorTypeSchema = z.enum(CapsuleActorTypeValues)

/**
 * Immutable actor provenance attached to a durable capsule operation.
 *
 * Actor IDs are polymorphic references and deliberately have no database
 * foreign key. Historical operation attribution must remain available after a
 * principal is retired.
 */
export const CapsuleActorReferenceSchema = z
  .object({
    type: CapsuleActorTypeSchema,
    id: z.uuid(),
  })
  .strict()

export type CapsuleActorReference = z.infer<typeof CapsuleActorReferenceSchema>
