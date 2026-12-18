import { z } from 'zod'
import { CapsuleBlueprintIdentifierSchema } from '../blueprint/provision'

export const CapsuleVolumeIdentityComponentSchema = z
  .string()
  .min(1)
  .max(255)
  .refine(
    value =>
      value.trim() === value &&
      value !== '.' &&
      value !== '..' &&
      !value.includes('/') &&
      !/[\u0000-\u001f\u007f]/.test(value),
    {
      message: 'Volume identities must be concrete provider identity components.',
    },
  )

export const CapsuleVolumeIdentitySchema = z
  .object({
    project: CapsuleVolumeIdentityComponentSchema,
    pool: CapsuleVolumeIdentityComponentSchema,
    volume: CapsuleVolumeIdentityComponentSchema,
  })
  .strict()

/**
 * A provider volume observed at one exact creation time. Publication records
 * this evidence for both the installation source and the shared destination.
 */
export const CapsuleVolumePinSchema = CapsuleVolumeIdentitySchema.extend({
  createdAt: z.string().datetime({ offset: true }),
}).strict()

/**
 * Exact provider snapshot a managed volume is cloned from.
 *
 * Incus exposes no content hash, so `createdAt` is observed from the provider
 * when the pin is written and compared verbatim before provisioning. Seeds
 * and forks both produce pins.
 */
export const CapsuleVolumeSourcePinSchema = CapsuleVolumePinSchema.extend({
  snapshot: CapsuleVolumeIdentityComponentSchema,
}).strict()

/**
 * Pins keyed by Blueprint volume name. Recipe-backed consumers additionally
 * resolve their application source through their immutable seed binding.
 */
export const CapsuleVolumeSourcePinsSchema = z.record(CapsuleBlueprintIdentifierSchema, CapsuleVolumeSourcePinSchema)

export type CapsuleVolumeIdentity = z.infer<typeof CapsuleVolumeIdentitySchema>
export type CapsuleVolumePin = z.infer<typeof CapsuleVolumePinSchema>
export type CapsuleVolumeSourcePin = z.infer<typeof CapsuleVolumeSourcePinSchema>
export type CapsuleVolumeSourcePins = z.infer<typeof CapsuleVolumeSourcePinsSchema>
