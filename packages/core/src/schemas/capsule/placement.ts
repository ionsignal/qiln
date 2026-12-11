import { z } from 'zod'
import { CapsuleBlueprintAbsolutePathSchema, CapsuleBlueprintIdentifierSchema } from '../blueprint/provision'

export const HOST_BINDINGS_SCHEMA_VERSION = 1 as const
export const CAPSULE_PLACEMENT_PIN_SCHEMA_VERSION = 1 as const

const IncusNameSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/, {
  message: 'Incus pool, network, and ACL names must be concrete provider identities.',
})

/**
 * Absolute host directories keyed by a logical name. Host bindings key them by
 * binding name, and placement pins key them by Blueprint bind volume name.
 */
const DirectoriesSchema = z.record(CapsuleBlueprintIdentifierSchema, CapsuleBlueprintAbsolutePathSchema)

/**
 * What one host supplies to the Blueprints it runs. The installer writes this
 * file and the Worker reads it at boot. Blueprints declare requirements and
 * never name pools, networks, host paths, or cards. The Worker reads GPU
 * inventory from Incus itself.
 *
 * `reserveBytes` is pool space withheld from capsules for orchestrator state,
 * and `volumeQuotaBytes` is the quota of every managed capsule volume.
 */
export const HostBindingsSchema = z
  .object({
    schemaVersion: z.literal(HOST_BINDINGS_SCHEMA_VERSION),
    pool: IncusNameSchema,
    network: IncusNameSchema,
    acl: IncusNameSchema,
    directories: DirectoriesSchema,
    reserveBytes: z.number().int().nonnegative(),
    volumeQuotaBytes: z.number().int().positive(),
  })
  .strict()

/**
 * The host placement resolved at create acceptance and written once to the
 * capsule. Deletion, snapshot, and reconstruction read this pin instead of the
 * live bindings, so rebinding a host can never redirect an existing capsule.
 */
export const CapsulePlacementPinSchema = z
  .object({
    schemaVersion: z.literal(CAPSULE_PLACEMENT_PIN_SCHEMA_VERSION),
    pool: IncusNameSchema,
    network: IncusNameSchema,
    acl: IncusNameSchema,
    volumeQuotaBytes: z.number().int().positive(),
    binds: DirectoriesSchema,
  })
  .strict()

export type HostBindings = z.infer<typeof HostBindingsSchema>
export type CapsulePlacementPin = z.infer<typeof CapsulePlacementPinSchema>
