import type { RelationsBuilderColumnBase } from 'drizzle-orm'
import type { RelationFragmentManyFn, RelationFragmentOneFn } from '../relations'
import type { CapsuleTables } from './schema'

type CapsuleTableName = Extract<keyof CapsuleTables, string>

/**
 * Relation helpers derived from the physical capsule schema, so a new table or
 * column needs no parallel hand-written helper list. Host users are the only
 * foreign table the capsule domain relates to.
 */
export type CapsuleRelationHelpers = {
  [TTable in CapsuleTableName]: {
    [TColumn in keyof CapsuleTables[TTable]['$inferSelect']]: RelationsBuilderColumnBase<TTable>
  }
} & {
  one: { [TTable in CapsuleTableName | 'users']: RelationFragmentOneFn<TTable> }
  many: { [TTable in CapsuleTableName | 'users']: RelationFragmentManyFn<TTable> }
  users: { id: RelationsBuilderColumnBase<'users'> }
}

/**
 * Defines the complete relation fragment owned by the capsule domain.
 *
 * Relations describe navigable ownership and provenance. Complete
 * managed-volume coverage, Blueprint and rootfs pin verification, provider
 * outcomes, and base operation discriminator agreement remain
 * operation-specific transaction responsibilities.
 */
export function defineCapsuleRelations(helpers: CapsuleRelationHelpers) {
  return {
    users: {
      branchPreviews: helpers.many.capsuleBranchPreviews({
        from: helpers.users.id,
        to: helpers.capsuleBranchPreviews.ownerId,
      }),
    },
    capsules: {
      owner: helpers.one.users({
        from: helpers.capsules.ownerId,
        to: helpers.users.id,
        optional: false,
      }),
      branches: helpers.many.capsuleBranches({
        from: helpers.capsules.id,
        to: helpers.capsuleBranches.capsuleId,
      }),
      operations: helpers.many.capsuleOperations({
        from: helpers.capsules.id,
        to: helpers.capsuleOperations.capsuleId,
      }),
      operationSteps: helpers.many.capsuleOperationSteps({
        from: helpers.capsules.id,
        to: helpers.capsuleOperationSteps.capsuleId,
      }),
      snapshots: helpers.many.capsuleSnapshots({
        from: helpers.capsules.id,
        to: helpers.capsuleSnapshots.capsuleId,
      }),
      branchPreviews: helpers.many.capsuleBranchPreviews({
        from: helpers.capsules.id,
        to: helpers.capsuleBranchPreviews.capsuleId,
      }),
    },
    capsuleBranches: {
      owner: helpers.one.users({
        from: helpers.capsuleBranches.ownerId,
        to: helpers.users.id,
        optional: false,
      }),
      capsule: helpers.one.capsules({
        from: helpers.capsuleBranches.capsuleId,
        to: helpers.capsules.id,
        optional: false,
      }),
      createOperation: helpers.one.capsuleCreateOperations({
        from: helpers.capsuleBranches.id,
        to: helpers.capsuleCreateOperations.rootBranchId,
        optional: true,
      }),
      runtimeOperations: helpers.many.capsuleBranchRuntimeOperations({
        from: helpers.capsuleBranches.id,
        to: helpers.capsuleBranchRuntimeOperations.branchId,
      }),
      operationSteps: helpers.many.capsuleOperationSteps({
        from: helpers.capsuleBranches.id,
        to: helpers.capsuleOperationSteps.branchId,
      }),
      resources: helpers.many.capsuleBranchResources({
        from: helpers.capsuleBranches.id,
        to: helpers.capsuleBranchResources.branchId,
      }),
      previews: helpers.many.capsuleBranchPreviews({
        from: helpers.capsuleBranches.id,
        to: helpers.capsuleBranchPreviews.branchId,
      }),
      snapshots: helpers.many.capsuleSnapshots({
        from: helpers.capsuleBranches.id,
        to: helpers.capsuleSnapshots.sourceBranchId,
      }),
      snapshotCreates: helpers.many.capsuleSnapshotCreateOperations({
        from: helpers.capsuleBranches.id,
        to: helpers.capsuleSnapshotCreateOperations.sourceBranchId,
      }),
    },
    capsuleOperations: {
      owner: helpers.one.users({
        from: helpers.capsuleOperations.ownerId,
        to: helpers.users.id,
        optional: false,
      }),
      capsule: helpers.one.capsules({
        from: helpers.capsuleOperations.capsuleId,
        to: helpers.capsules.id,
        optional: false,
      }),
      createOperation: helpers.one.capsuleCreateOperations({
        from: helpers.capsuleOperations.id,
        to: helpers.capsuleCreateOperations.operationId,
        optional: true,
      }),
      destroyOperation: helpers.one.capsuleDestroyOperations({
        from: helpers.capsuleOperations.id,
        to: helpers.capsuleDestroyOperations.operationId,
        optional: true,
      }),
      retiredSnapshots: helpers.many.capsuleSnapshots({
        from: helpers.capsuleOperations.id,
        to: helpers.capsuleSnapshots.retiredByOperationId,
      }),
      branchRuntimeOperation: helpers.one.capsuleBranchRuntimeOperations({
        from: helpers.capsuleOperations.id,
        to: helpers.capsuleBranchRuntimeOperations.operationId,
        optional: true,
      }),
      snapshotCreateOperation: helpers.one.capsuleSnapshotCreateOperations({
        from: helpers.capsuleOperations.id,
        to: helpers.capsuleSnapshotCreateOperations.operationId,
        optional: true,
      }),
      steps: helpers.many.capsuleOperationSteps({
        from: helpers.capsuleOperations.id,
        to: helpers.capsuleOperationSteps.operationId,
      }),
      resourcesCreated: helpers.many.capsuleBranchResources({
        from: helpers.capsuleOperations.id,
        to: helpers.capsuleBranchResources.createdByOperationId,
      }),
      resourcesLastTouched: helpers.many.capsuleBranchResources({
        from: helpers.capsuleOperations.id,
        to: helpers.capsuleBranchResources.lastOperationId,
      }),
    },
    capsuleCreateOperations: {
      operation: helpers.one.capsuleOperations({
        from: helpers.capsuleCreateOperations.operationId,
        to: helpers.capsuleOperations.id,
        optional: false,
      }),
      rootBranch: helpers.one.capsuleBranches({
        from: helpers.capsuleCreateOperations.rootBranchId,
        to: helpers.capsuleBranches.id,
        optional: false,
      }),
    },
    capsuleDestroyOperations: {
      operation: helpers.one.capsuleOperations({
        from: helpers.capsuleDestroyOperations.operationId,
        to: helpers.capsuleOperations.id,
        optional: false,
      }),
      resources: helpers.many.capsuleDestroyResources({
        from: helpers.capsuleDestroyOperations.operationId,
        to: helpers.capsuleDestroyResources.operationId,
      }),
    },
    capsuleDestroyResources: {
      operation: helpers.one.capsuleDestroyOperations({
        from: helpers.capsuleDestroyResources.operationId,
        to: helpers.capsuleDestroyOperations.operationId,
        optional: false,
      }),
    },
    capsuleBranchRuntimeOperations: {
      operation: helpers.one.capsuleOperations({
        from: helpers.capsuleBranchRuntimeOperations.operationId,
        to: helpers.capsuleOperations.id,
        optional: false,
      }),
      branch: helpers.one.capsuleBranches({
        from: helpers.capsuleBranchRuntimeOperations.branchId,
        to: helpers.capsuleBranches.id,
        optional: false,
      }),
    },
    capsuleOperationSteps: {
      owner: helpers.one.users({
        from: helpers.capsuleOperationSteps.ownerId,
        to: helpers.users.id,
        optional: false,
      }),
      capsule: helpers.one.capsules({
        from: helpers.capsuleOperationSteps.capsuleId,
        to: helpers.capsules.id,
        optional: false,
      }),
      operation: helpers.one.capsuleOperations({
        from: helpers.capsuleOperationSteps.operationId,
        to: helpers.capsuleOperations.id,
        optional: false,
      }),
      branch: helpers.one.capsuleBranches({
        from: helpers.capsuleOperationSteps.branchId,
        to: helpers.capsuleBranches.id,
        optional: true,
      }),
    },
    capsuleBranchResources: {
      owner: helpers.one.users({
        from: helpers.capsuleBranchResources.ownerId,
        to: helpers.users.id,
        optional: false,
      }),
      branch: helpers.one.capsuleBranches({
        from: helpers.capsuleBranchResources.branchId,
        to: helpers.capsuleBranches.id,
        optional: true,
      }),
      createdByOperation: helpers.one.capsuleOperations({
        from: helpers.capsuleBranchResources.createdByOperationId,
        to: helpers.capsuleOperations.id,
        optional: true,
      }),
      lastOperation: helpers.one.capsuleOperations({
        from: helpers.capsuleBranchResources.lastOperationId,
        to: helpers.capsuleOperations.id,
        optional: true,
      }),
      snapshotResources: helpers.many.capsuleSnapshotResourceReferences({
        from: helpers.capsuleBranchResources.id,
        to: helpers.capsuleSnapshotResourceReferences.sourceBranchResourceId,
      }),
      snapshotCreateResources: helpers.many.capsuleSnapshotCreateResources({
        from: helpers.capsuleBranchResources.id,
        to: helpers.capsuleSnapshotCreateResources.sourceBranchResourceId,
      }),
    },
    capsuleBranchPreviews: {
      owner: helpers.one.users({
        from: helpers.capsuleBranchPreviews.ownerId,
        to: helpers.users.id,
        optional: false,
      }),
      capsule: helpers.one.capsules({
        from: helpers.capsuleBranchPreviews.capsuleId,
        to: helpers.capsules.id,
        optional: false,
      }),
      branch: helpers.one.capsuleBranches({
        from: helpers.capsuleBranchPreviews.branchId,
        to: helpers.capsuleBranches.id,
        optional: false,
      }),
    },
    capsuleSnapshots: {
      capsule: helpers.one.capsules({
        from: helpers.capsuleSnapshots.capsuleId,
        to: helpers.capsules.id,
        optional: false,
      }),
      sourceBranch: helpers.one.capsuleBranches({
        from: helpers.capsuleSnapshots.sourceBranchId,
        to: helpers.capsuleBranches.id,
        optional: false,
      }),
      retiredByOperation: helpers.one.capsuleOperations({
        from: helpers.capsuleSnapshots.retiredByOperationId,
        to: helpers.capsuleOperations.id,
        optional: true,
      }),
      createOperation: helpers.one.capsuleSnapshotCreateOperations({
        from: helpers.capsuleSnapshots.id,
        to: helpers.capsuleSnapshotCreateOperations.snapshotId,
        optional: false,
      }),
      resourceReferences: helpers.many.capsuleSnapshotResourceReferences({
        from: helpers.capsuleSnapshots.id,
        to: helpers.capsuleSnapshotResourceReferences.snapshotId,
      }),
    },
    capsuleSnapshotCreateOperations: {
      operation: helpers.one.capsuleOperations({
        from: helpers.capsuleSnapshotCreateOperations.operationId,
        to: helpers.capsuleOperations.id,
        optional: false,
      }),
      sourceBranch: helpers.one.capsuleBranches({
        from: helpers.capsuleSnapshotCreateOperations.sourceBranchId,
        to: helpers.capsuleBranches.id,
        optional: false,
      }),
      snapshot: helpers.one.capsuleSnapshots({
        from: helpers.capsuleSnapshotCreateOperations.snapshotId,
        to: helpers.capsuleSnapshots.id,
        optional: true,
      }),
      resources: helpers.many.capsuleSnapshotCreateResources({
        from: helpers.capsuleSnapshotCreateOperations.operationId,
        to: helpers.capsuleSnapshotCreateResources.operationId,
      }),
    },
    capsuleSnapshotCreateResources: {
      operation: helpers.one.capsuleSnapshotCreateOperations({
        from: helpers.capsuleSnapshotCreateResources.operationId,
        to: helpers.capsuleSnapshotCreateOperations.operationId,
        optional: false,
      }),
      sourceResource: helpers.one.capsuleBranchResources({
        from: helpers.capsuleSnapshotCreateResources.sourceBranchResourceId,
        to: helpers.capsuleBranchResources.id,
        optional: false,
      }),
      snapshotResourceReference: helpers.one.capsuleSnapshotResourceReferences({
        from: helpers.capsuleSnapshotCreateResources.id,
        to: helpers.capsuleSnapshotResourceReferences.createResourceId,
        optional: true,
      }),
    },
    capsuleSnapshotResourceReferences: {
      snapshot: helpers.one.capsuleSnapshots({
        from: helpers.capsuleSnapshotResourceReferences.snapshotId,
        to: helpers.capsuleSnapshots.id,
        optional: false,
      }),
      sourceResource: helpers.one.capsuleBranchResources({
        from: helpers.capsuleSnapshotResourceReferences.sourceBranchResourceId,
        to: helpers.capsuleBranchResources.id,
        optional: false,
      }),
      createResource: helpers.one.capsuleSnapshotCreateResources({
        from: helpers.capsuleSnapshotResourceReferences.createResourceId,
        to: helpers.capsuleSnapshotCreateResources.id,
        optional: false,
      }),
    },
  }
}
