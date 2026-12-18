import { capsuleEnums, createCapsuleSchema } from '@qiln/core/server'
import { users } from './users'

/**
 * Shared capsule handles keep Web, SSH, Worker, and migration composition bound
 * to the same physical identities without importing application runtimes.
 */
export const capsuleTables = createCapsuleSchema(users.id)

/**
 * Enums and tables are exported individually because migration tooling only
 * discovers top-level exports.
 */
export const {
  capsuleActorTypeEnum,
  capsuleDestroyResourceStatusEnum,
  capsuleLifecycleStatusEnum,
  capsuleOperationStatusEnum,
  capsuleOperationStepStatusEnum,
  capsuleOperationTypeEnum,
  capsulePreviewStatusEnum,
  capsuleResourceCleanupPolicyEnum,
  capsuleResourceStatusEnum,
  capsuleResourceTypeEnum,
  capsuleRuntimeStatusEnum,
  capsuleSeedRoleEnum,
  capsuleSnapshotCreateResourceStatusEnum,
  capsuleSnapshotResourceKindEnum,
  capsuleSnapshotResourceProviderEnum,
  seedBuildStatusEnum,
} = capsuleEnums

export const {
  capsules,
  capsuleOperations,
  capsuleDestroyOperations,
  capsuleDestroyResources,
  seedBuilds,
  capsuleSeedBindings,
  capsuleOperationSteps,
  capsuleResources,
  capsulePreviews,
  capsuleGpuAssignments,
  capsuleSnapshots,
  capsuleForks,
  capsuleSnapshotResourceReferences,
  capsuleSnapshotCreateResources,
} = capsuleTables

export const capsuleSchema = {
  ...capsuleEnums,
  ...capsuleTables,
} as const
