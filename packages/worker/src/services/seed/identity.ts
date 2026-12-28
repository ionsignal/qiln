import {
  SEED_BUILD_POLICY_VERSION,
  SEED_BUILD_PROJECT,
  SEED_BUILD_SNAPSHOT,
  SEED_BUILD_VOLUME_PREFIX,
  SeedBuildIdentitySchema,
  SeedBuildStorageSchema,
  SeedPublishedSourceSchema,
  deepFreeze,
  digestCanonicalJsonValue,
  digestSeedBuild,
  verifySeedBuildIdentity,
  type CapsuleBlueprintPin,
  type CapsulePlacementPin,
  type CapsuleRootfsImagePin,
  type SeedBuildStorage,
  type SeedInstallationPolicy,
  type SeedPublishedSource,
} from '@qiln/core/server'
import { IncusError } from '../../errors'
import { checkoutDigest } from '../recipe/checkout'
import type { SeedBuild, SeedRequirement, SeedUse } from './types'

/**
 * Installation sizing and guest identity are platform policy, not values
 * inherited from the requesting capsule. A personalized runtime configuration
 * must never influence an environment reused by another owner.
 */
export const installationPolicy = deepFreeze({
  user: 1000,
  group: 1000,
  home: '/home/qiln',
  path: '/usr/local/bin:/usr/bin:/bin',
  config: {
    'security.privileged': 'false',
    'security.nesting': 'false',
    'boot.autostart': 'false',
    'limits.cpu': '4',
    'limits.memory': '4GB',
  },
} satisfies SeedInstallationPolicy)

export function seedRequirement(
  blueprintPin: CapsuleBlueprintPin,
  rootfsImagePin: CapsuleRootfsImagePin,
): SeedRequirement | null {
  const { recipe, provisioning } = blueprintPin.blueprint
  if (!recipe) {
    return null
  }
  const volume = provisioning.volumes.find(candidate => candidate.name === recipe.volume)
  if (!volume || volume.type !== 'empty' || !volume.versioned || volume.readonly) {
    throw new IncusError('The pinned recipe has no writable versioned installation volume.', 'CONFLICT')
  }
  return {
    recipe,
    identity: SeedBuildIdentitySchema.parse({
      policyVersion: SEED_BUILD_POLICY_VERSION,
      recipeDigest: recipe.digest,
      checkoutDigest,
      imageFingerprint: rootfsImagePin.fingerprint,
      architecture: 'amd64',
      mountPath: volume.mount_path,
      shifted: volume.shifted,
      installation: installationPolicy,
    }),
  }
}

export function seedStorage(buildId: string, placement: CapsulePlacementPin): SeedBuildStorage {
  return SeedBuildStorageSchema.parse({
    project: SEED_BUILD_PROJECT,
    pool: placement.pool,
    volume: `${SEED_BUILD_VOLUME_PREFIX}${buildId}`,
    snapshot: SEED_BUILD_SNAPSHOT,
    volumeQuotaBytes: placement.volumeQuotaBytes,
  })
}

/**
 * Existing artifacts retain their original storage placement. A changed host
 * binding cannot redirect an accepted build or authorize a replacement.
 */
export function assertBuild(build: SeedBuild, requirement: SeedRequirement, placement: CapsulePlacementPin): void {
  const identity = verifySeedBuildIdentity(build.identity, build.digest)
  const storage = SeedBuildStorageSchema.parse({
    project: build.project,
    pool: build.pool,
    volume: build.volume,
    snapshot: build.snapshot,
    volumeQuotaBytes: build.volumeQuotaBytes,
  })
  if (
    build.digest !== digestSeedBuild(requirement.identity) ||
    identity.recipeDigest !== requirement.recipe.digest ||
    storage.volume !== `${SEED_BUILD_VOLUME_PREFIX}${build.id}` ||
    storage.pool !== placement.pool
  ) {
    throw new IncusError('The selected seed build contradicts its accepted requirements or placement.', 'CONFLICT', {
      buildId: build.id,
    })
  }
}

export function assertPublishedSource(build: SeedBuild, value: unknown): SeedPublishedSource {
  const source = SeedPublishedSourceSchema.parse(value)
  if (
    source.project !== build.project ||
    source.pool !== build.pool ||
    source.volume !== build.volume ||
    source.snapshot !== build.snapshot
  ) {
    throw new IncusError('Published seed source does not match its reserved storage identity.', 'CONFLICT', {
      buildId: build.id,
    })
  }
  return source
}

export function publishedSource(build: SeedBuild): SeedPublishedSource {
  if (
    build.status !== 'ready' ||
    build.installedAt === null ||
    build.installationOperationId === null ||
    build.copyIntentAt === null ||
    build.copySource === null ||
    build.copiedAt === null ||
    build.volumeCreatedAt === null ||
    build.snapshotIntentAt === null ||
    build.publishedAt === null ||
    build.sourcePin === null ||
    build.failedAt !== null
  ) {
    throw new IncusError('Seed build has no complete publication evidence.', 'CONFLICT', {
      buildId: build.id,
      status: build.status,
    })
  }
  return assertPublishedSource(build, build.sourcePin)
}

export function consumerSource({ binding, build }: SeedUse): SeedPublishedSource {
  if (binding.role === 'builder' || binding.sourcePin === null || binding.resolvedAt === null) {
    throw new IncusError('Seed consumer has no resolved publication source.', 'CONFLICT', {
      operationId: binding.operationId,
      buildId: build.id,
    })
  }
  const source = publishedSource(build)
  if (digestCanonicalJsonValue(source) !== digestCanonicalJsonValue(binding.sourcePin)) {
    throw new IncusError('Seed binding does not match the published source.', 'CONFLICT', {
      operationId: binding.operationId,
      buildId: build.id,
    })
  }
  return source
}

/**
 * Only publication receives shared-artifact markers. Consumer clones receive
 * their own explicit capsule volume configuration.
 */
export function publicationConfig(build: SeedBuild): Record<string, string> {
  return {
    size: String(build.volumeQuotaBytes),
    ...(build.identity.shifted ? { 'security.shifted': 'true' } : {}),
    'user.qiln.managed': 'true',
    'user.qiln.seed_build_id': build.id,
    'user.qiln.seed_digest': build.digest,
  }
}
