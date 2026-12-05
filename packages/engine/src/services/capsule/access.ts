import { and, eq } from 'drizzle-orm'
import { GlobalError, GlobalErrorCode } from '@qiln/core/server'
import type { EnginePersistence } from '../../persistence'

/**
 * Provides defense in depth at the authenticated Engine boundary.
 *
 * Missing and foreign capsules are intentionally indistinguishable. The Worker
 * remains authoritative and repeats this ownership proof before validating
 * capsule reads or accepting capsule mutations.
 */
export async function assertOwnedCapsule(
  persistence: EnginePersistence,
  ownerId: string,
  capsuleId: string,
): Promise<void> {
  const { db, tables } = persistence
  const capsules = tables.capsules
  const [capsule] = await db
    .select({
      id: capsules.id,
    })
    .from(capsules)
    .where(and(eq(capsules.id, capsuleId), eq(capsules.ownerId, ownerId)))
    .limit(1)
  if (!capsule) {
    throw new GlobalError('Capsule not found or access denied.', GlobalErrorCode.NOT_FOUND, {
      capsuleId,
    })
  }
}
