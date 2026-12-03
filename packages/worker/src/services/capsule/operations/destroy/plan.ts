import { asc, eq, inArray, or } from 'drizzle-orm'
import {
  CapsuleDestroyPlanSchema,
  digestCanonicalJsonValue,
  type CapsulePersistence,
  type CapsuleTables,
} from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { IncusError } from '../../../../errors'
import { proveBranch } from './proof/branch'
import { branchTargets, verifyResources } from './proof/resource'
import { snapshotTargets } from './proof/snapshot'
import { routeTargets } from './proof/route'
import type { DestroyTransaction } from './persistence/locks'
import type { DestroyBranch, DestroyOperation, DestroyPlan } from './types'

/**
 * Builds deletion authority without invoking the current create planner.
 *
 * The caller holds the capsule lock and its new destroy-operation fence.
 * Missing accounting does not erase targets retained by immutable provenance.
 */
export class DestroyPlanner<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(
    private readonly persistence: CapsulePersistence<TDatabase, TTables>,
    private readonly server: string,
  ) {}

  public async build(
    tx: DestroyTransaction<TDatabase>,
    operation: DestroyOperation,
    branches: readonly DestroyBranch[],
  ): Promise<DestroyPlan> {
    const t = this.persistence.tables
    const branchIds = branches.map(branch => branch.id)
    const operations = await tx
      .select()
      .from(t.capsuleOperations)
      .where(eq(t.capsuleOperations.capsuleId, operation.capsuleId))
      .orderBy(asc(t.capsuleOperations.id))
      .for('update')
    if (
      operations.some(
        candidate =>
          candidate.ownerId !== operation.ownerId ||
          (candidate.id !== operation.id && (candidate.status === 'accepted' || candidate.status === 'running')),
      )
    ) {
      throw new IncusError('Destroy planning requires exclusive, owner-consistent capsule operation scope.', 'CONFLICT')
    }
    const operationIds = operations.map(candidate => candidate.id)
    const byOperation = new Map(operations.map(candidate => [candidate.id, candidate]))
    const creates = await tx
      .select()
      .from(t.capsuleCreateOperations)
      .where(
        or(
          inArray(t.capsuleCreateOperations.operationId, operationIds),
          inArray(t.capsuleCreateOperations.rootBranchId, branchIds),
        ),
      )
      .for('update')
    const proofs = new Map(branches.map(branch => [branch.id, proveBranch(branch, byOperation, creates)] as const))
    if (creates.some(create => !proofs.has(create.rootBranchId))) {
      throw new IncusError('Destroy origin operations reference branches outside the capsule.', 'CONFLICT')
    }
    const resources = await tx
      .select()
      .from(t.capsuleBranchResources)
      .where(
        or(
          inArray(t.capsuleBranchResources.branchId, branchIds),
          inArray(t.capsuleBranchResources.createdByOperationId, operationIds),
        ),
      )
      .orderBy(asc(t.capsuleBranchResources.id))
      .for('update')
    for (const proof of proofs.values()) {
      verifyResources(
        proof,
        resources.filter(
          resource => resource.branchId === proof.branch.id || resource.createdByOperationId === proof.origin.id,
        ),
      )
    }
    if (
      resources.some(
        resource =>
          ![...proofs.values()].some(
            proof => resource.branchId === proof.branch.id || resource.createdByOperationId === proof.origin.id,
          ),
      )
    ) {
      throw new IncusError('Destroy found unattributable branch resource accounting.', 'CONFLICT')
    }
    const snapshots = await tx
      .select()
      .from(t.capsuleSnapshots)
      .where(eq(t.capsuleSnapshots.capsuleId, operation.capsuleId))
      .orderBy(asc(t.capsuleSnapshots.id))
      .for('update')
    const snapshotIds = snapshots.map(snapshot => snapshot.id)
    const captures = await tx
      .select()
      .from(t.capsuleSnapshotCreateOperations)
      .where(
        or(
          inArray(t.capsuleSnapshotCreateOperations.operationId, operationIds),
          inArray(t.capsuleSnapshotCreateOperations.sourceBranchId, branchIds),
          snapshotIds.length === 0 ? undefined : inArray(t.capsuleSnapshotCreateOperations.snapshotId, snapshotIds),
        ),
      )
      .for('update')
    const captureIds = captures.map(capture => capture.operationId)
    const captureResources =
      captureIds.length === 0
        ? []
        : await tx
            .select()
            .from(t.capsuleSnapshotCreateResources)
            .where(inArray(t.capsuleSnapshotCreateResources.operationId, captureIds))
            .for('update')
    const references =
      snapshotIds.length === 0
        ? []
        : await tx
            .select()
            .from(t.capsuleSnapshotResourceReferences)
            .where(inArray(t.capsuleSnapshotResourceReferences.snapshotId, snapshotIds))
            .for('update')
    const snapshotPlans = snapshotTargets({
      branches: proofs,
      operations: byOperation,
      snapshots,
      extensions: captures,
      resources: captureResources,
      references,
      branchResources: resources,
    })
    const previews = await tx
      .select()
      .from(t.capsuleBranchPreviews)
      .where(
        or(
          eq(t.capsuleBranchPreviews.capsuleId, operation.capsuleId),
          inArray(t.capsuleBranchPreviews.branchId, branchIds),
        ),
      )
      .for('update')
    const routes = routeTargets({
      ownerId: operation.ownerId,
      capsuleId: operation.capsuleId,
      server: this.server,
      branches: proofs,
      previews,
    })
    const branchPlans = [...proofs.values()].flatMap(branchTargets)
    const instances = branchPlans.filter(resource => resource.target.kind === 'instance')
    const volumes = branchPlans.filter(resource => resource.target.kind === 'volume')
    const ordered = [...routes, ...instances, ...snapshotPlans, ...volumes]
    const identities = new Set<string>()
    for (const resource of ordered) {
      const digest = digestCanonicalJsonValue(resource.target)
      if (identities.has(digest)) {
        throw new IncusError('Destroy plan contains overlapping provider ownership claims.', 'CONFLICT', {
          targetDigest: digest,
        })
      }
      identities.add(digest)
    }
    return {
      document: CapsuleDestroyPlanSchema.parse({
        schemaVersion: 1,
        branchIds,
        resources: ordered,
      }),
      ordered,
    }
  }
}
