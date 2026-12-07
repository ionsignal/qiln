import { asc, eq } from 'drizzle-orm'
import type { CapsulePersistence, CapsuleTables, CapsuleTransaction } from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { IncusError } from '../../../../errors'

/**
 * Enforces the lifecycle boundary between mutable capsule previews and capsule
 * mutations that can stop, freeze, or retire the preview upstream.
 *
 * A preview must be durably inactive before its runtime stops or enters Create
 * Snapshot, and before the capsule can be normally destroyed. Locking preview
 * rows inside the caller's aggregate transaction prevents a concurrent Caddy
 * apply from racing past that lifecycle boundary.
 */
export class PreviewGate<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(private readonly persistence: CapsulePersistence<TDatabase, TTables>) {}

  public async assertWithdrawn(tx: CapsuleTransaction<TDatabase>, ownerId: string, capsuleId: string): Promise<void> {
    const previews = this.persistence.tables.capsulePreviews
    const records = await tx
      .select({
        id: previews.id,
        ownerId: previews.ownerId,
        applicationName: previews.applicationName,
        status: previews.status,
      })
      .from(previews)
      .where(eq(previews.capsuleId, capsuleId))
      .orderBy(asc(previews.applicationName), asc(previews.id))
      .for('update')
    if (records.some(preview => preview.ownerId !== ownerId)) {
      throw new IncusError('Capsule preview ownership does not match the lifecycle mutation aggregate.', 'CONFLICT', {
        ownerId,
        capsuleId,
      })
    }
    const blocking = records.filter(preview => preview.status !== 'inactive')
    if (blocking.length > 0) {
      throw new IncusError(
        'Capsule lifecycle mutation requires every preview route to be fully withdrawn first.',
        'CONFLICT',
        {
          ownerId,
          capsuleId,
          previews: blocking.map(preview => ({
            previewId: preview.id,
            applicationName: preview.applicationName,
            status: preview.status,
          })),
        },
      )
    }
  }
}
