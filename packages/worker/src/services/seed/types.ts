import type {
  CapsuleTables,
  CapsuleVolumePin,
  SeedBuildIdentity,
  SeedPublishedSource,
  SeedRecipeBundle,
  SeedRecipeRequirement,
} from '@qiln/core/server'

export type SeedBuildRow = CapsuleTables['seedBuilds']['$inferSelect']
export type SeedBuild = Omit<SeedBuildRow, 'files'>
export type SeedBinding = CapsuleTables['capsuleSeedBindings']['$inferSelect']
export type SeedCapsule = CapsuleTables['capsules']['$inferSelect']

/**
 * The binding determines how the capsule obtains its application volume.
 * The build independently owns the shared provider artifact.
 */
export interface SeedUse {
  binding: SeedBinding
  build: SeedBuild
}

export interface SeedRequirement {
  recipe: SeedRecipeRequirement
  identity: SeedBuildIdentity
}

export interface SeedInstallation {
  build: SeedBuild
  bundle: SeedRecipeBundle
}

export interface SeedPublicationSource {
  project: string
  pool: string
  volume: string
  instanceName: string
}

export type SeedPublicationTransition =
  | { kind: 'installed'; installationOperationId: string }
  | { kind: 'copy_intent'; source: CapsuleVolumePin }
  | { kind: 'copied'; volumeCreatedAt: string }
  | { kind: 'snapshot_intent' }
  | { kind: 'published'; source: SeedPublishedSource }

export interface SeedFailure {
  operationId: string
  phase: string
  safe: boolean
  abandoned: boolean
  error: unknown
}
