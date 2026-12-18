import { and, asc, eq, inArray, notInArray } from 'drizzle-orm'
import {
  CapsuleDestroyPlanSchema,
  type CapsulePersistence,
  type CapsuleTables,
  type CapsuleTransaction,
} from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { IncusError } from '../../../../errors'
import { lockResources } from '../../locks'
import { proveCapsule } from './proof/capsule'
import { capsuleTargets, verifyResources } from './proof/resource'
import { snapshotTargets } from './proof/snapshot'
import { routeTargets } from './proof/route'
import { targetDigest } from './persistence/targets'
import type { SeedStore } from '../../../seed'
import type { DestroyCapsule, DestroyOperation, DestroyPlan } from './types'

/**
 * Builds deletion authority without invoking the current create planner.
 *
 * The caller holds the capsule lock and its new destroy-operation fence.
 * Missing accounting does not erase targets retained by immutable provenance.
 * Shared seed artifacts never enter the capsule deletion footprint.
 */
export class DestroyPlanner<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(
    private readonly persistence: CapsulePersistence<TDatabase, TTables>,
    private readonly server: string,
    private readonly seeds: Pick<SeedStore<TDatabase, TTables>, 'assertDestroyable'>,
  ) {}

  /**
   * Both normal and force destruction must preserve live fork origins and
   * installation volumes that an unresolved seed publication may still need.
   *
   * Admission holds the same capsule lock as fork acceptance and seed
   * publication. Planning repeats these checks before creating deletion
   * obligations. A ready seed no longer depends on the originating capsule.
   */
  public async assertDestroyable(tx: CapsuleTransaction<TDatabase>, capsuleId: string): Promise<void> {
    await this.seeds.assertDestroyable(tx, capsuleId)
    const { capsuleForks, capsuleSnapshots, capsules } = this.persistence.tables
    const [fork] = await tx
      .select({ id: capsules.id })
      .from(capsuleForks)
      .innerJoin(capsuleSnapshots, eq(capsuleSnapshots.id, capsuleForks.originSnapshotId))
      .innerJoin(capsules, eq(capsules.id, capsuleForks.capsuleId))
      .where(
        and(
          eq(capsuleSnapshots.capsuleId, capsuleId),
          notInArray(capsules.lifecycleStatus, ['destroyed', 'creation_failed']),
        ),
      )
      .limit(1)
    if (fork) {
      throw new IncusError('Capsule snapshots have live forks. Destroy the forks first.', 'CONFLICT', {
        capsuleId,
        forkCapsuleId: fork.id,
      })
    }
  }

  public async build(
    tx: CapsuleTransaction<TDatabase>,
    operation: DestroyOperation,
    capsule: DestroyCapsule,
  ): Promise<DestroyPlan> {
    await this.assertDestroyable(tx, capsule.id)
    const t = this.persistence.tables
    const operations = await tx
      .select()
      .from(t.capsuleOperations)
      .where(eq(t.capsuleOperations.capsuleId, capsule.id))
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
    const proof = proveCapsule(capsule, operations)
    const capsuleResources = await lockResources<TDatabase>(tx, t, capsule.id)
    verifyResources(proof, capsuleResources)
    const snapshots = await tx
      .select()
      .from(t.capsuleSnapshots)
      .where(eq(t.capsuleSnapshots.capsuleId, capsule.id))
      .orderBy(asc(t.capsuleSnapshots.id))
      .for('update')
    const snapshotOperationIds = operations
      .filter(candidate => candidate.type === 'snapshot_create')
      .map(candidate => candidate.id)
    const resources =
      snapshotOperationIds.length === 0
        ? []
        : await tx
            .select()
            .from(t.capsuleSnapshotCreateResources)
            .where(inArray(t.capsuleSnapshotCreateResources.operationId, snapshotOperationIds))
            .for('update')
    const references =
      snapshots.length === 0
        ? []
        : await tx
            .select()
            .from(t.capsuleSnapshotResourceReferences)
            .where(
              inArray(
                t.capsuleSnapshotResourceReferences.snapshotId,
                snapshots.map(snapshot => snapshot.id),
              ),
            )
            .for('update')
    const previews = await tx
      .select()
      .from(t.capsulePreviews)
      .where(eq(t.capsulePreviews.capsuleId, capsule.id))
      .for('update')
    const footprint = capsuleTargets(proof)
    const ordered = [
      ...routeTargets({ capsule, blueprint: proof.blueprint, server: this.server, previews }),
      ...footprint.filter(resource => resource.target.kind === 'instance'),
      ...snapshotTargets({ proof, operations, snapshots, resources, references, capsuleResources }),
      ...footprint.filter(resource => resource.target.kind === 'volume'),
    ]
    const identities = new Set<string>()
    for (const resource of ordered) {
      const digest = targetDigest(resource.target)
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
        resources: ordered,
      }),
      ordered,
    }
  }
}
