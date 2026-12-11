import { notInArray } from 'drizzle-orm'
import {
  CAPSULE_PLACEMENT_PIN_SCHEMA_VERSION,
  isManagedVolume,
  type CapsuleBlueprint,
  type CapsulePersistence,
  type CapsulePlacementPin,
  type CapsuleTables,
  type HostBindings,
} from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { IncusError } from '../../../errors'
import { gpuCount, pickGpus } from './gpu'
import type { IncusResourcesClient } from '../../../incus/client/resources'

type CapsuleRow = CapsuleTables['capsules']['$inferSelect']

/**
 * Pool space one capsule of this Blueprint may grow into, since every managed
 * volume carries the host quota.
 */
function footprintBytes(blueprint: CapsuleBlueprint, volumeQuotaBytes: number): number {
  return blueprint.provisioning.volumes.filter(isManagedVolume).length * volumeQuotaBytes
}

/**
 * Admission against the host bindings and the live host inventory.
 *
 * Resolving a placement writes nothing, so callers run it before any durable
 * capsule exists. The returned pin is the only placement authority a capsule
 * keeps. The free-space check is advisory: ZFS quotas do not reserve space, so
 * it compares ledger commitments with the pool budget rather than live usage.
 * The GPU check is presence only. Free cards are claimed when the capsule starts.
 */
export class PlacementService<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(
    private readonly persistence: CapsulePersistence<TDatabase, TTables>,
    private readonly bindings: HostBindings,
    private readonly resources: IncusResourcesClient,
  ) {}

  public async resolve(blueprint: CapsuleBlueprint): Promise<CapsulePlacementPin> {
    const { pool, network, acl, volumeQuotaBytes } = this.bindings
    const binds = this.binds(blueprint)
    const count = gpuCount(blueprint)
    if (pickGpus(count, await this.resources.gpus()) === null) {
      throw new IncusError('The host does not have enough GPUs for the Blueprint accelerator.', 'CONFLICT', {
        count,
      })
    }
    await this.assertCapacity(blueprint)
    return {
      schemaVersion: CAPSULE_PLACEMENT_PIN_SCHEMA_VERSION,
      pool,
      network,
      acl,
      volumeQuotaBytes,
      binds,
    }
  }

  /**
   * Create Snapshot needs room for provider snapshots, so live free space must
   * stay above the host reserve.
   */
  public async assertSnapshotHeadroom(): Promise<void> {
    const { pool, reserveBytes } = this.bindings
    const { totalBytes, usedBytes } = await this.resources.capacity(pool)
    if (totalBytes - usedBytes < reserveBytes) {
      throw new IncusError('The storage pool has less free space than the host reserve.', 'CONFLICT', {
        pool,
        freeBytes: totalBytes - usedBytes,
        reserveBytes,
      })
    }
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

  private async assertCapacity(blueprint: CapsuleBlueprint): Promise<void> {
    const { pool, reserveBytes, volumeQuotaBytes } = this.bindings
    const { capsules } = this.persistence.tables
    const live: Pick<CapsuleRow, 'blueprintPin' | 'placementPin'>[] = await this.persistence.db
      .select({ blueprintPin: capsules.blueprintPin, placementPin: capsules.placementPin })
      .from(capsules)
      .where(notInArray(capsules.lifecycleStatus, ['destroyed', 'creation_failed']))
    const committedBytes = live.reduce(
      (total, capsule) =>
        total + footprintBytes(capsule.blueprintPin.blueprint, capsule.placementPin.volumeQuotaBytes),
      0,
    )
    const requestedBytes = footprintBytes(blueprint, volumeQuotaBytes)
    const { totalBytes } = await this.resources.capacity(pool)
    const budgetBytes = totalBytes - reserveBytes
    if (committedBytes + requestedBytes > budgetBytes) {
      throw new IncusError('The storage pool cannot admit another capsule of this Blueprint.', 'CONFLICT', {
        pool,
        committedBytes,
        requestedBytes,
        budgetBytes,
      })
    }
  }
}
