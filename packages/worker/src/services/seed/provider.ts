import {
  CapsuleVolumePinSchema,
  SeedPublishedSourceSchema,
  type CapsuleVolumePin,
  type SeedPublishedSource,
} from '@qiln/core/server'
import { IncusError } from '../../errors'
import { INCUS_NO_EXPIRY, type IncusClient } from '../../incus/client'
import { publicationConfig, publishedSource } from './identity'
import type { SeedBuild, SeedPublicationSource } from './types'

/**
 * Provider operations for shared artifacts. The caller must commit the
 * corresponding publication intent before invoking either mutation.
 *
 * Provider unavailability, missing artifacts and identity mismatches are
 * errors. None of these outcomes authorizes a replacement build.
 */
export class SeedProvider {
  constructor(private readonly incus: IncusClient) {}

  public async inspectSource(build: SeedBuild, source: SeedPublicationSource): Promise<CapsuleVolumePin> {
    const project = this.incus.project(source.project)
    const { data } = await project.instances.state(source.instanceName)
    if (data.status !== 'Stopped') {
      throw new IncusError('Seed publication requires a positively confirmed stopped builder.', 'CONFLICT', {
        buildId: build.id,
      })
    }
    const volume = await project.storage.get(source.pool, source.volume)
    if (
      volume.project !== source.project ||
      source.pool !== build.pool ||
      volume.config['user.qiln.seed_source_id'] !== build.id ||
      volume.config.size !== String(build.volumeQuotaBytes) ||
      (volume.config['security.shifted'] === 'true') !== build.identity.shifted
    ) {
      throw new IncusError('Installation volume does not match its reserved seed build.', 'CONFLICT', {
        buildId: build.id,
      })
    }
    return CapsuleVolumePinSchema.parse({
      project: source.project,
      pool: source.pool,
      volume: source.volume,
      createdAt: volume.created_at,
    })
  }

  public async copy(build: SeedBuild, source: SeedPublicationSource): Promise<string> {
    if (build.status !== 'publishing' || build.copyIntentAt === null || !build.copySource || build.copiedAt !== null) {
      throw new IncusError('Seed volume copy requires an outstanding durable copy intent.', 'CONFLICT')
    }
    const observed = await this.inspectSource(build, source)
    const pinned = CapsuleVolumePinSchema.parse(build.copySource)
    if (
      observed.project !== pinned.project ||
      observed.pool !== pinned.pool ||
      observed.volume !== pinned.volume ||
      observed.createdAt !== pinned.createdAt
    ) {
      throw new IncusError('The installation volume changed after publication intent.', 'CONFLICT', {
        buildId: build.id,
      })
    }
    const storage = this.incus.project(build.project).storage
    await storage.copy(build.pool, build.volume, pinned, publicationConfig(build))
    return await this.verifyVolume(build)
  }

  public async snapshot(build: SeedBuild): Promise<SeedPublishedSource> {
    if (
      build.status !== 'publishing' ||
      build.volumeCreatedAt === null ||
      build.snapshotIntentAt === null ||
      build.sourcePin !== null
    ) {
      throw new IncusError('Seed snapshot creation requires an outstanding durable snapshot intent.', 'CONFLICT')
    }
    await this.verifyVolume(build)
    const storage = this.incus.project(build.project).storage
    await storage.snapshots.create(build.pool, build.volume, build.snapshot, 'permanent')
    return await this.inspectSnapshot(build)
  }

  /**
   * Read both identities. A replacement volume containing a similarly named
   * snapshot must not satisfy an existing published pin.
   */
  public async verify(build: SeedBuild): Promise<SeedPublishedSource> {
    const expected = publishedSource(build)
    const observed = await this.inspectSnapshot(build)
    if (expected.createdAt !== observed.createdAt) {
      throw new IncusError('The published seed snapshot no longer matches its immutable source pin.', 'CONFLICT', {
        buildId: build.id,
      })
    }
    return expected
  }

  private async verifyVolume(build: SeedBuild): Promise<string> {
    const volume = await this.incus.project(build.project).storage.get(build.pool, build.volume)
    if (
      volume.project !== build.project ||
      (build.volumeCreatedAt !== null && volume.created_at !== build.volumeCreatedAt)
    ) {
      throw new IncusError('The shared seed volume does not match its reserved identity.', 'CONFLICT', {
        buildId: build.id,
      })
    }
    this.assertConfiguration(build, volume.config)
    return volume.created_at
  }

  private async inspectSnapshot(build: SeedBuild): Promise<SeedPublishedSource> {
    if (build.volumeCreatedAt === null) {
      throw new IncusError('Shared seed volume creation has not been verified.', 'CONFLICT')
    }
    await this.verifyVolume(build)
    const snapshot = await this.incus.project(build.project).storage.snapshots.get(
      build.pool,
      build.volume,
      build.snapshot,
    )
    this.assertConfiguration(build, snapshot.config)
    if (snapshot.expires_at !== null && snapshot.expires_at !== INCUS_NO_EXPIRY) {
      throw new IncusError('Shared seed snapshot has an unconfirmed or expiring retention policy.', 'CONFLICT', {
        buildId: build.id,
      })
    }
    return SeedPublishedSourceSchema.parse({
      project: build.project,
      pool: build.pool,
      volume: build.volume,
      snapshot: build.snapshot,
      createdAt: snapshot.created_at,
    })
  }

  private assertConfiguration(build: SeedBuild, config: Record<string, string>): void {
    const expected = publicationConfig(build)
    if (
      Object.entries(expected).some(([key, value]) => config[key] !== value) ||
      (config['security.shifted'] === 'true') !== build.identity.shifted ||
      config['security.unmapped'] === 'true'
    ) {
      throw new IncusError('Shared seed storage configuration or ownership markers do not match.', 'CONFLICT', {
        buildId: build.id,
      })
    }
  }
}
