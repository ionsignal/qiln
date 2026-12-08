import { z } from 'zod'

const ProviderIdentitySchema = z
  .string()
  .min(1)
  .max(255)
  .refine(value => value.trim() === value && !value.includes('/') && !/[\u0000-\u001f\u007f]/.test(value), {
    message: 'Volume source identities must be concrete provider identity components.',
  })

/**
 * Exact provider snapshot a managed volume is cloned from.
 *
 * Incus exposes no content hash, so `createdAt` is observed from the provider
 * when the pin is written and compared verbatim before provisioning. Seeds
 * (create) and forks both produce pins.
 */
export const CapsuleVolumeSourcePinSchema = z
  .object({
    project: ProviderIdentitySchema,
    pool: ProviderIdentitySchema,
    volume: ProviderIdentitySchema,
    snapshot: ProviderIdentitySchema,
    createdAt: z.string().datetime({ offset: true }),
  })
  .strict()

/**
 * Pins keyed by Blueprint volume name. A volume without a pin is created empty.
 */
export const CapsuleVolumeSourcePinsSchema = z.record(z.string(), CapsuleVolumeSourcePinSchema)

export type CapsuleVolumeSourcePin = z.infer<typeof CapsuleVolumeSourcePinSchema>
export type CapsuleVolumeSourcePins = z.infer<typeof CapsuleVolumeSourcePinsSchema>
