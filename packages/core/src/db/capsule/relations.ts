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
      capsulePreviews: helpers.many.capsulePreviews({
        from: helpers.users.id,
        to: helpers.capsulePreviews.ownerId,
      }),
    },
    capsules: {
      owner: helpers.one.users({
        from: helpers.capsules.ownerId,
        to: helpers.users.id,
        optional: false,
      }),
      operations: helpers.many.capsuleOperations({
        from: helpers.capsules.id,
        to: helpers.capsuleOperations.capsuleId,
      }),
      operationSteps: helpers.many.capsuleOperationSteps({
        from: helpers.capsules.id,
        to: helpers.capsuleOperationSteps.capsuleId,
      }),
      resources: helpers.many.capsuleResources({
        from: helpers.capsules.id,
        to: helpers.capsuleResources.capsuleId,
      }),
      previews: helpers.many.capsulePreviews({
        from: helpers.capsules.id,
        to: helpers.capsulePreviews.capsuleId,
      }),
      snapshots: helpers.many.capsuleSnapshots({
        from: helpers.capsules.id,
        to: helpers.capsuleSnapshots.capsuleId,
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
      destroyOperation: helpers.one.capsuleDestroyOperations({
        from: helpers.capsuleOperations.id,
        to: helpers.capsuleDestroyOperations.operationId,
        optional: true,
      }),
      seedBinding: helpers.one.capsuleSeedBindings({
        from: helpers.capsuleOperations.id,
        to: helpers.capsuleSeedBindings.operationId,
        optional: true,
      }),
      seedBuild: helpers.one.seedBuilds({
        from: helpers.capsuleOperations.id,
        to: helpers.seedBuilds.builderOperationId,
        optional: true,
      }),
      createdSnapshot: helpers.one.capsuleSnapshots({
        from: helpers.capsuleOperations.id,
        to: helpers.capsuleSnapshots.createdByOperationId,
        optional: true,
      }),
      retiredSnapshots: helpers.many.capsuleSnapshots({
        from: helpers.capsuleOperations.id,
        to: helpers.capsuleSnapshots.retiredByOperationId,
      }),
      snapshotCreateResources: helpers.many.capsuleSnapshotCreateResources({
        from: helpers.capsuleOperations.id,
        to: helpers.capsuleSnapshotCreateResources.operationId,
      }),
      steps: helpers.many.capsuleOperationSteps({
        from: helpers.capsuleOperations.id,
        to: helpers.capsuleOperationSteps.operationId,
      }),
      resourcesCreated: helpers.many.capsuleResources({
        from: helpers.capsuleOperations.id,
        to: helpers.capsuleResources.createdByOperationId,
      }),
      resourcesLastTouched: helpers.many.capsuleResources({
        from: helpers.capsuleOperations.id,
        to: helpers.capsuleResources.lastOperationId,
      }),
    },
    seedBuilds: {
      builderOperation: helpers.one.capsuleOperations({
        from: helpers.seedBuilds.builderOperationId,
        to: helpers.capsuleOperations.id,
        optional: false,
      }),
      bindings: helpers.many.capsuleSeedBindings({
        from: helpers.seedBuilds.id,
        to: helpers.capsuleSeedBindings.buildId,
      }),
    },
    capsuleSeedBindings: {
      operation: helpers.one.capsuleOperations({
        from: helpers.capsuleSeedBindings.operationId,
        to: helpers.capsuleOperations.id,
        optional: false,
      }),
      build: helpers.one.seedBuilds({
        from: helpers.capsuleSeedBindings.buildId,
        to: helpers.seedBuilds.id,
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
    },
    capsuleResources: {
      owner: helpers.one.users({
        from: helpers.capsuleResources.ownerId,
        to: helpers.users.id,
        optional: false,
      }),
      capsule: helpers.one.capsules({
        from: helpers.capsuleResources.capsuleId,
        to: helpers.capsules.id,
        optional: false,
      }),
      createdByOperation: helpers.one.capsuleOperations({
        from: helpers.capsuleResources.createdByOperationId,
        to: helpers.capsuleOperations.id,
        optional: true,
      }),
      lastOperation: helpers.one.capsuleOperations({
        from: helpers.capsuleResources.lastOperationId,
        to: helpers.capsuleOperations.id,
        optional: true,
      }),
      snapshotResources: helpers.many.capsuleSnapshotResourceReferences({
        from: helpers.capsuleResources.id,
        to: helpers.capsuleSnapshotResourceReferences.sourceResourceId,
      }),
      snapshotCreateResources: helpers.many.capsuleSnapshotCreateResources({
        from: helpers.capsuleResources.id,
        to: helpers.capsuleSnapshotCreateResources.sourceResourceId,
      }),
    },
    capsulePreviews: {
      owner: helpers.one.users({
        from: helpers.capsulePreviews.ownerId,
        to: helpers.users.id,
        optional: false,
      }),
      capsule: helpers.one.capsules({
        from: helpers.capsulePreviews.capsuleId,
        to: helpers.capsules.id,
        optional: false,
      }),
    },
    capsuleSnapshots: {
      capsule: helpers.one.capsules({
        from: helpers.capsuleSnapshots.capsuleId,
        to: helpers.capsules.id,
        optional: false,
      }),
      createdByOperation: helpers.one.capsuleOperations({
        from: helpers.capsuleSnapshots.createdByOperationId,
        to: helpers.capsuleOperations.id,
        optional: false,
      }),
      retiredByOperation: helpers.one.capsuleOperations({
        from: helpers.capsuleSnapshots.retiredByOperationId,
        to: helpers.capsuleOperations.id,
        optional: true,
      }),
      resourceReferences: helpers.many.capsuleSnapshotResourceReferences({
        from: helpers.capsuleSnapshots.id,
        to: helpers.capsuleSnapshotResourceReferences.snapshotId,
      }),
    },
    capsuleSnapshotCreateResources: {
      operation: helpers.one.capsuleOperations({
        from: helpers.capsuleSnapshotCreateResources.operationId,
        to: helpers.capsuleOperations.id,
        optional: false,
      }),
      sourceResource: helpers.one.capsuleResources({
        from: helpers.capsuleSnapshotCreateResources.sourceResourceId,
        to: helpers.capsuleResources.id,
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
      sourceResource: helpers.one.capsuleResources({
        from: helpers.capsuleSnapshotResourceReferences.sourceResourceId,
        to: helpers.capsuleResources.id,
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
