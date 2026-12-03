import {
  capsuleActorTypeEnum,
  capsuleDestroyResourceStatusEnum,
  capsuleBranchResourceCleanupPolicyEnum,
  capsuleBranchResourceStatusEnum,
  capsuleBranchResourceTypeEnum,
  capsuleBranchPreviewStatusEnum,
  capsuleBranchStatusEnum,
  capsuleLifecycleStatusEnum,
  capsuleOperationStatusEnum,
  capsuleOperationStepStatusEnum,
  capsuleOperationTypeEnum,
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
  capsuleBranchResourceCleanupPolicyEnum,
  capsuleBranchResourceStatusEnum,
  capsuleBranchResourceTypeEnum,
  capsuleBranchPreviewStatusEnum,
  capsuleBranchStatusEnum,
  capsuleLifecycleStatusEnum,
  capsuleOperationStatusEnum,
  capsuleOperationStepStatusEnum,
  capsuleOperationTypeEnum,
  capsuleSnapshotCreateResourceStatusEnum,
  capsuleSnapshotResourceKindEnum,
  capsuleSnapshotResourceProviderEnum,
}

export const {
  capsules,
  capsuleBranches,
  capsuleOperations,
  capsuleCreateOperations,
  capsuleDestroyOperations,
  capsuleDestroyResources,
  capsuleBranchRuntimeOperations,
  capsuleOperationSteps,
  capsuleBranchResources,
  capsuleBranchPreviews,
  capsuleSnapshots,
  capsuleSnapshotResourceReferences,
  capsuleSnapshotCreateOperations,
  capsuleSnapshotCreateResources,
} = capsuleTables

export const capsuleSchema = {
  capsuleActorTypeEnum,
  capsuleDestroyResourceStatusEnum,
  capsuleBranchStatusEnum,
  capsuleBranchPreviewStatusEnum,
  capsuleBranchResourceCleanupPolicyEnum,
  capsuleBranchResourceStatusEnum,
  capsuleBranchResourceTypeEnum,
  capsuleLifecycleStatusEnum,
  capsuleOperationStatusEnum,
  capsuleOperationStepStatusEnum,
  capsuleOperationTypeEnum,
  capsuleSnapshotCreateResourceStatusEnum,
  capsuleSnapshotResourceKindEnum,
  capsuleSnapshotResourceProviderEnum,
  ...capsuleTables,
} as const
