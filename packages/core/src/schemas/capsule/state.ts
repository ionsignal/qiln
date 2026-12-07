import { z } from 'zod'

export const CapsuleNameSchema = z
  .string()
  .min(1)
  .max(50)
  .regex(
    /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,48}[a-zA-Z0-9])?$/,
    'Capsule name must be alphanumeric, can contain hyphens, but cannot start or end with a hyphen.',
  )

/**
 * Durable lifecycle state for the capsule aggregate.
 *
 * `destroying` is the durable mutation fence while an accepted destroy
 * operation executes under the Worker control plane.
 */
export const CapsuleLifecycleStatus = {
  PROVISIONING: 'provisioning',
  ACTIVE: 'active',
  DESTROYING: 'destroying',
  DESTROYED: 'destroyed',
  CREATION_FAILED: 'creation_failed',
  CLEANUP_REQUIRED: 'cleanup_required',
} as const

export type CapsuleLifecycleStatusValue = (typeof CapsuleLifecycleStatus)[keyof typeof CapsuleLifecycleStatus]

export const CapsuleLifecycleStatusValues = [
  CapsuleLifecycleStatus.PROVISIONING,
  CapsuleLifecycleStatus.ACTIVE,
  CapsuleLifecycleStatus.DESTROYING,
  CapsuleLifecycleStatus.DESTROYED,
  CapsuleLifecycleStatus.CREATION_FAILED,
  CapsuleLifecycleStatus.CLEANUP_REQUIRED,
] as const

export const CapsuleLifecycleStatusSchema = z.enum(CapsuleLifecycleStatusValues)

/**
 * Runtime state of an active capsule. It is null for every other lifecycle
 * status. `snapshotting`, `starting`, and `stopping` fence the capsule while
 * their operation executes; `error` is reconciler-owned and self-healing.
 */
export const CapsuleRuntimeStatusValues = ['offline', 'starting', 'online', 'stopping', 'snapshotting', 'error'] as const

export const CapsuleRuntimeStatusSchema = z.enum(CapsuleRuntimeStatusValues)

export const CapsuleTimestampSchema = z.string().datetime({
  offset: true,
})

/**
 * Client-safe capsule state.
 *
 * Provider resources stay outside this summary so capsule state cannot be
 * confused with Incus state. `runtimeIp` is the last recorded address, not a
 * live observation.
 */
export const CapsuleStateSchema = z
  .object({
    capsuleId: z.uuid(),
    name: CapsuleNameSchema,
    lifecycleStatus: CapsuleLifecycleStatusSchema,
    runtimeStatus: CapsuleRuntimeStatusSchema.nullable(),
    runtimeIp: z.string().min(1).nullable(),
    destroyedAt: CapsuleTimestampSchema.nullable(),
  })
  .strict()

export type CapsuleName = z.infer<typeof CapsuleNameSchema>
export type CapsuleRuntimeStatus = z.infer<typeof CapsuleRuntimeStatusSchema>
export type CapsuleState = z.infer<typeof CapsuleStateSchema>
