import { CapsuleStateSchema, toNullableIsoTimestamp, type CapsuleState, type CapsuleTables } from '@qiln/core/server'

export type CapsuleStateSource = Pick<
  CapsuleTables['capsules']['$inferSelect'],
  'id' | 'name' | 'lifecycleStatus' | 'runtimeStatus' | 'runtimeIp' | 'destroyedAt'
>

/**
 * Maps a committed capsule row into the client-safe state contract.
 *
 * Callers select state returned by a committed transaction or authoritative
 * read. This helper converts timestamps and validates only; it contains no
 * transition policy.
 */
export function toCapsuleState(source: CapsuleStateSource): CapsuleState {
  return CapsuleStateSchema.parse({
    capsuleId: source.id,
    name: source.name,
    lifecycleStatus: source.lifecycleStatus,
    runtimeStatus: source.runtimeStatus,
    runtimeIp: source.runtimeIp,
    destroyedAt: toNullableIsoTimestamp(source.destroyedAt, 'destroyedAt'),
  })
}
