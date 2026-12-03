import type { PgColumn } from 'drizzle-orm/pg-core'
import { createCapsuleBranchesTable } from './branch/record'
import { createCapsuleBranchResourcesTable } from './branch/resource'
import { createCapsuleCreateOperationsTable } from './operation/create'
import { createCapsuleDestroyOperationsTable, createCapsuleDestroyResourcesTable } from './operation/destroy'
import { createCapsuleOperationsTable } from './operation/record'
import { createCapsuleBranchRuntimeOperationsTable } from './operation/runtime'
import {
  createCapsuleSnapshotCreateOperationsTable,
  createCapsuleSnapshotCreateResourcesTable,
} from './operation/snapshot'
import { createCapsuleOperationStepsTable } from './operation/step'
import { createCapsuleBranchPreviewsTable } from './preview'
import { createCapsulesTable } from './record'
import { createCapsuleSnapshotsTable } from './snapshot/record'
import { createCapsuleSnapshotResourceReferencesTable } from './snapshot/resource'

/**
 * Creates the complete capsule-domain physical schema using one host-provided
 * user identity column.
 *
 * Package repositories must receive these exact composed handles through
 * `CapsulePersistence`. Previews consume the capsule and branch handles created
 * here.
 */
export function createCapsuleSchema<TUserIdColumn extends PgColumn>(userIdColumn: TUserIdColumn) {
  const capsules = createCapsulesTable(userIdColumn)
  const capsuleBranches = createCapsuleBranchesTable(userIdColumn, capsules.id)
  const capsuleOperations = createCapsuleOperationsTable(userIdColumn, capsules.id)
  const capsuleDestroyOperations = createCapsuleDestroyOperationsTable(capsuleOperations.id)
  const capsuleDestroyResources = createCapsuleDestroyResourcesTable(capsuleDestroyOperations.operationId)
  const capsuleBranchRuntimeOperations = createCapsuleBranchRuntimeOperationsTable(
    capsuleOperations.id,
    capsuleBranches.id,
  )
  const capsuleCreateOperations = createCapsuleCreateOperationsTable(capsuleOperations.id, capsuleBranches.id)
  const capsuleBranchResources = createCapsuleBranchResourcesTable(
    userIdColumn,
    capsuleBranches.id,
    capsuleOperations.id,
  )
  const capsuleOperationSteps = createCapsuleOperationStepsTable(
    userIdColumn,
    capsules.id,
    capsuleOperations.id,
    capsuleBranches.id,
  )
  const capsuleBranchPreviews = createCapsuleBranchPreviewsTable(userIdColumn, capsules.id, capsuleBranches.id)
  const capsuleSnapshots = createCapsuleSnapshotsTable(capsules.id, capsuleBranches.id, capsuleOperations.id)
  const capsuleSnapshotCreateOperations = createCapsuleSnapshotCreateOperationsTable(
    capsuleOperations.id,
    capsuleBranches.id,
    capsuleSnapshots.id,
  )
  const capsuleSnapshotCreateResources = createCapsuleSnapshotCreateResourcesTable(
    capsuleSnapshotCreateOperations.operationId,
    capsuleBranchResources.id,
  )
  const capsuleSnapshotResourceReferences = createCapsuleSnapshotResourceReferencesTable(
    capsuleSnapshots.id,
    capsuleBranchResources.id,
    capsuleSnapshotCreateResources.id,
  )
  return {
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
    capsuleSnapshotCreateOperations,
    capsuleSnapshotCreateResources,
    capsuleSnapshotResourceReferences,
  }
}

export type CapsuleTables = ReturnType<typeof createCapsuleSchema>
