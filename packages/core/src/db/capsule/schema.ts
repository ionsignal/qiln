import type { PgColumn } from 'drizzle-orm/pg-core'
import { createCapsuleForksTable } from './fork'
import { createCapsuleGpuAssignmentsTable } from './gpu'
import { capsuleResourceCleanupPolicyEnum, capsuleResourceStatusEnum, capsuleResourceTypeEnum, createCapsuleResourcesTable } from './resource'
import { createSeedBuildsTable, seedBuildStatusEnum } from './seed'
import {
  capsuleDestroyResourceStatusEnum,
  createCapsuleDestroyOperationsTable,
  createCapsuleDestroyResourcesTable,
} from './operation/destroy'
import {
  capsuleActorTypeEnum,
  capsuleOperationStatusEnum,
  capsuleOperationTypeEnum,
  createCapsuleOperationsTable,
} from './operation/record'
import { capsuleSeedRoleEnum, createCapsuleSeedBindingsTable } from './operation/seed'
import { capsuleSnapshotCreateResourceStatusEnum, createCapsuleSnapshotCreateResourcesTable } from './operation/snapshot'
import { capsuleOperationStepStatusEnum, createCapsuleOperationStepsTable } from './operation/step'
import { capsulePreviewStatusEnum, createCapsulePreviewsTable } from './preview'
import { capsuleLifecycleStatusEnum, capsuleRuntimeStatusEnum, createCapsulesTable } from './record'
import { createCapsuleSnapshotsTable } from './snapshot/record'
import {
  capsuleSnapshotResourceKindEnum,
  capsuleSnapshotResourceProviderEnum,
  createCapsuleSnapshotResourceReferencesTable,
} from './snapshot/resource'

/**
 * Physical enum types of the capsule domain. Hosts export them beside the
 * tables so migration tooling sees every type.
 */
export const capsuleEnums = {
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
} as const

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
  const seedBuilds = createSeedBuildsTable(capsuleOperations.id)
  const capsuleSeedBindings = createCapsuleSeedBindingsTable(capsuleOperations.id, seedBuilds.id)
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
    seedBuilds,
    capsuleSeedBindings,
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
