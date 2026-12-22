import {
  CAPSULE_PLACEMENT_PIN_SCHEMA_VERSION,
  CapsulePlacementPinSchema,
  type CapsuleBlueprint,
  type CapsulePersistence,
  type CapsulePlacementPin,
  type CapsuleTables,
  type HostBindings,
} from '@qiln/core/server'
import { IncusError } from '../../../errors'
import { gpuCount, pickGpus } from './gpu'
import { StorageAdmission } from './storage'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type { IncusResourcesClient } from '../../../incus/client/resources'

/**
 * Resolves portable Blueprint requirements against the host bindings and
 * live accelerator inventory.
 *
 * Resolution writes nothing. The resulting pin becomes the capsule's immutable
 * placement authority at acceptance. Storage admission runs separately inside
 * that transaction, after the seed reservation determines the actual footprint.
 *
 * The GPU check is presence only. Free cards are claimed when the capsule starts.
 */
export class PlacementService<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  public readonly storage: StorageAdmission<TDatabase>

  constructor(
    persistence: CapsulePersistence<TDatabase, TTables>,
    private readonly bindings: HostBindings,
    private readonly resources: IncusResourcesClient,
  ) {
    this.storage = new StorageAdmission<TDatabase>(persistence.tables, resources, bindings.reserveBytes)
  }

  public async resolve(blueprint: CapsuleBlueprint): Promise<CapsulePlacementPin> {
    const { pool, network, acl, volumeQuotaBytes } = this.bindings
    const binds = this.binds(blueprint)
    const count = gpuCount(blueprint)
    if (count > 0 && pickGpus(count, await this.resources.gpus()) === null) {
      throw new IncusError(
        'The host does not have enough GPUs for the Blueprint accelerator.',
        'CONFLICT',
        { count },
        'GPU_UNAVAILABLE',
      )
    }
    return CapsulePlacementPinSchema.parse({
      schemaVersion: CAPSULE_PLACEMENT_PIN_SCHEMA_VERSION,
      pool,
      network,
      acl,
      volumeQuotaBytes,
      binds,
    })
  }

  /**
   * Create Snapshot needs room for provider snapshots in the capsule's pinned
   * pool, so live free space there must stay above the host reserve.
   */
  public async assertSnapshotHeadroom(pool: string): Promise<void> {
    await this.storage.observe(pool)
  }

  private binds(blueprint: CapsuleBlueprint): Record<string, string> {
    const { directories } = this.bindings
    return Object.fromEntries(
      blueprint.provisioning.volumes.flatMap((volume): (readonly [string, string])[] => {
        if (volume.type !== 'bind') {
          return []
        }
        if (!Object.hasOwn(directories, volume.binding)) {
          throw new IncusError(`The host has no directory bound as '${volume.binding}'.`, 'CONFLICT', {
            volumeName: volume.name,
            binding: volume.binding,
          })
        }
        return [[volume.name, directories[volume.binding]]]
      }),
    )
  }
}
