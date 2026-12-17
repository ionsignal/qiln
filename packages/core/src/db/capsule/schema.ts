import type { PgColumn } from 'drizzle-orm/pg-core'
import { createCapsuleForksTable } from './fork'
import { createCapsuleGpuAssignmentsTable } from './gpu'
import { createCapsuleResourcesTable } from './resource'
import { createCapsuleDestroyOperationsTable, createCapsuleDestroyResourcesTable } from './operation/destroy'
import { createCapsuleOperationsTable } from './operation/record'
import { createCapsuleRecipeInstallsTable } from './operation/recipe'
import { createCapsuleSnapshotCreateResourcesTable } from './operation/snapshot'
import { createCapsuleOperationStepsTable } from './operation/step'
import { createCapsulePreviewsTable } from './preview'
import { createCapsulesTable } from './record'
import { createCapsuleSnapshotsTable } from './snapshot/record'
import { createCapsuleSnapshotResourceReferencesTable } from './snapshot/resource'

/**
 * Creates the complete capsule-domain physical schema using one host-provided
 * user identity column.
 *
 * Package repositories must receive these exact composed handles through
 * `CapsulePersistence`.
 */
export function createCapsuleSchema<TUserIdColumn extends PgColumn>(userIdColumn: TUserIdColumn) {
  const capsules = createCapsulesTable(userIdColumn)
  const capsuleOperations = createCapsuleOperationsTable(userIdColumn, capsules.id)
  const capsuleDestroyOperations = createCapsuleDestroyOperationsTable(capsuleOperations.id)
  const capsuleDestroyResources = createCapsuleDestroyResourcesTable(capsuleDestroyOperations.operationId)
  const capsuleRecipeInstalls = createCapsuleRecipeInstallsTable(capsuleOperations.id)
  const capsuleResources = createCapsuleResourcesTable(userIdColumn, capsules.id, capsuleOperations.id)
  const capsuleOperationSteps = createCapsuleOperationStepsTable(userIdColumn, capsules.id, capsuleOperations.id)
  const capsulePreviews = createCapsulePreviewsTable(userIdColumn, capsules.id)
  const capsuleGpuAssignments = createCapsuleGpuAssignmentsTable(capsules.id, capsuleOperations.id)
  const capsuleSnapshots = createCapsuleSnapshotsTable(capsules.id, capsuleOperations.id)
  const capsuleForks = createCapsuleForksTable(capsules.id, capsuleSnapshots.id)
  const capsuleSnapshotCreateResources = createCapsuleSnapshotCreateResourcesTable(
    capsuleOperations.id,
    capsuleResources.id,
  )
  const capsuleSnapshotResourceReferences = createCapsuleSnapshotResourceReferencesTable(
    capsuleSnapshots.id,
    capsuleResources.id,
    capsuleSnapshotCreateResources.id,
  )
  return {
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
    capsuleSnapshotCreateResources,
    capsuleSnapshotResourceReferences,
  }
}

export type CapsuleTables = ReturnType<typeof createCapsuleSchema>
