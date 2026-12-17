import {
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
  capsuleSnapshotCreateResourceStatusEnum,
  capsuleSnapshotResourceKindEnum,
  capsuleSnapshotResourceProviderEnum,
  createCapsuleSchema,
} from '@qiln/core/server'
import { users } from './users'

/**
 * Shared capsule handles keep Web, SSH, and migration composition bound to the
 * same physical identities without importing either application's runtime.
 */
export const capsuleTables = createCapsuleSchema(users.id)

export {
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
  capsuleSnapshotCreateResourceStatusEnum,
  capsuleSnapshotResourceKindEnum,
  capsuleSnapshotResourceProviderEnum,
}

export const {
  capsules,
  capsuleOperations,
  capsuleDestroyOperations,
  capsuleDestroyResources,
  capsuleRecipeInstalls,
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
  capsuleSnapshotCreateResourceStatusEnum,
  capsuleSnapshotResourceKindEnum,
  capsuleSnapshotResourceProviderEnum,
  ...capsuleTables,
} as const
