import { and, eq } from 'drizzle-orm'
import {
  CapsuleOperationStatus,
  CapsuleOperationType,
  verifyCapsuleBlueprintPin,
  type CapsuleBlueprintPin,
  type CapsuleBranchName,
  type CapsuleBranchResourceInventoryDigest,
  type CapsulePersistence,
  type CapsuleRootfsImagePin,
  type CapsuleTables,
} from '@qiln/core/server'
import { IncusError } from '../../../errors'
import { readRootfs } from '../operations/shared/rootfs'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'

type Transaction<TDatabase extends PostgresJsDatabase> = Parameters<Parameters<TDatabase['transaction']>[0]>[0]

export interface CapsuleBranchProvenanceBranch {
  id: string
  ownerId: string
  capsuleId: string
  name: CapsuleBranchName
  isRootBranch: boolean
  blueprintName: string
  blueprintDigest: string
  cpu: string
  memory: string
  resourceInventoryDigest: CapsuleBranchResourceInventoryDigest | null
}

export interface CapsuleBranchProvenancePins {
  operationId: string
  blueprint: CapsuleBlueprintPin
  rootfsImagePin: CapsuleRootfsImagePin
}

/**
 * Resolves branch reconstruction evidence without consulting mutable catalogs
 * or provider state.
 *
 * The originating operation identity also lets mutation callers independently
 * verify resource creation provenance.
 */
export class CapsuleBranchProvenance<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(private readonly persistence: CapsulePersistence<TDatabase, TTables>) {}

  public async load(branch: CapsuleBranchProvenanceBranch): Promise<CapsuleBranchProvenancePins> {
    return await this.persistence.db.transaction(async tx => {
      return await this.lock(tx, branch)
    })
  }

  /**
   * Dashboard reads use their existing consistent transaction without taking
   * mutation locks. The caller supplies a branch read in that transaction.
   */
  public async read(
    tx: Transaction<TDatabase>,
    branch: CapsuleBranchProvenanceBranch,
  ): Promise<CapsuleBranchProvenancePins> {
    return await this.resolve(tx, branch, false)
  }

  public async lock(
    tx: Transaction<TDatabase>,
    branch: CapsuleBranchProvenanceBranch,
  ): Promise<CapsuleBranchProvenancePins> {
    const current = await this.lockBranch(tx, branch)
    return await this.resolve(tx, current, true)
  }

  private async resolve(
    tx: Transaction<TDatabase>,
    branch: CapsuleBranchProvenanceBranch,
    locked: boolean,
  ): Promise<CapsuleBranchProvenancePins> {
    const { capsuleCreateOperations } = this.persistence.tables
    const query = tx
      .select()
      .from(capsuleCreateOperations)
      .where(eq(capsuleCreateOperations.rootBranchId, branch.id))
      .limit(2)
    const creates = await (locked ? query.for('update') : query)
    if (creates.length !== 1) {
      throw new IncusError('Branch does not have exactly one create provenance record.', 'CONFLICT', {
        branchId: branch.id,
      })
    }
    const extension = creates[0]!
    await this.assertCompletedCreate(tx, extension.operationId, branch, locked)
    if (
      extension.rootBranchId !== branch.id ||
      extension.rootBranchName !== branch.name ||
      extension.blueprintName !== branch.blueprintName ||
      extension.blueprintDigest !== branch.blueprintDigest ||
      extension.cpu !== branch.cpu ||
      extension.memory !== branch.memory
    ) {
      throw new IncusError('Branch does not match its completed create operation.', 'CONFLICT', {
        branchId: branch.id,
        operationId: extension.operationId,
      })
    }
    const blueprint = verifyCapsuleBlueprintPin(extension.blueprintPin)
    if (blueprint.name !== extension.blueprintName || blueprint.digest !== extension.blueprintDigest) {
      throw new IncusError('Create provenance Blueprint pin does not match its immutable identity.', 'CONFLICT', {
        branchId: branch.id,
        operationId: extension.operationId,
        blueprintName: extension.blueprintName,
        blueprintDigest: extension.blueprintDigest,
        pinnedBlueprintName: blueprint.name,
        pinnedBlueprintDigest: blueprint.digest,
      })
    }
    return {
      operationId: extension.operationId,
      blueprint,
      rootfsImagePin: readRootfs(extension.rootfsImagePin, blueprint.blueprint.image_alias, {
        branchId: branch.id,
        operationId: extension.operationId,
      }),
    }
  }

  /**
   * Serializes standalone and transaction-local provenance reads through the
   * capsule before locking branch or originating-operation evidence.
   *
   * The supplied branch is a candidate, not locking authority. Its identity and
   * reconstruction fields must still match after acquiring the parent lock.
   * Runtime and lifecycle eligibility remain the caller's responsibility.
   */
  private async lockBranch(
    tx: Transaction<TDatabase>,
    branch: CapsuleBranchProvenanceBranch,
  ): Promise<CapsuleBranchProvenanceBranch> {
    const { capsules, capsuleBranches } = this.persistence.tables
    const [capsule] = await tx
      .select({
        id: capsules.id,
      })
      .from(capsules)
      .where(and(eq(capsules.id, branch.capsuleId), eq(capsules.ownerId, branch.ownerId)))
      .for('update')
      .limit(1)
    if (!capsule) {
      throw new IncusError('Capsule not found or access denied while resolving branch provenance.', 'NOT_FOUND', {
        capsuleId: branch.capsuleId,
      })
    }
    const [current] = await tx
      .select()
      .from(capsuleBranches)
      .where(
        and(
          eq(capsuleBranches.id, branch.id),
          eq(capsuleBranches.ownerId, branch.ownerId),
          eq(capsuleBranches.capsuleId, capsule.id),
        ),
      )
      .for('update')
      .limit(1)
    if (!current) {
      throw new IncusError('Capsule branch not found or access denied while resolving provenance.', 'NOT_FOUND', {
        capsuleId: branch.capsuleId,
        branchId: branch.id,
      })
    }
    if (
      current.name !== branch.name ||
      current.isRootBranch !== branch.isRootBranch ||
      current.blueprintName !== branch.blueprintName ||
      current.blueprintDigest !== branch.blueprintDigest ||
      current.cpu !== branch.cpu ||
      current.memory !== branch.memory ||
      current.resourceInventoryDigest !== branch.resourceInventoryDigest
    ) {
      throw new IncusError('Branch provenance candidate changed while acquiring its parent locks.', 'CONFLICT', {
        capsuleId: branch.capsuleId,
        branchId: branch.id,
      })
    }
    return current
  }

  private async assertCompletedCreate(
    tx: Transaction<TDatabase>,
    operationId: string,
    branch: CapsuleBranchProvenanceBranch,
    locked: boolean,
  ): Promise<void> {
    const operations = this.persistence.tables.capsuleOperations
    const query = tx
      .select()
      .from(operations)
      .where(
        and(
          eq(operations.id, operationId),
          eq(operations.ownerId, branch.ownerId),
          eq(operations.capsuleId, branch.capsuleId),
        ),
      )
      .limit(1)
    const [operation] = await (locked ? query.for('update') : query)
    if (
      !operation ||
      operation.type !== CapsuleOperationType.CREATE ||
      operation.status !== CapsuleOperationStatus.COMPLETED ||
      operation.completedAt === null ||
      operation.ownerId !== branch.ownerId ||
      operation.capsuleId !== branch.capsuleId ||
      operation.failedAt !== null ||
      operation.failureCode !== null ||
      operation.failureMessage !== null ||
      operation.failureDetails !== null
    ) {
      throw new IncusError('Branch provenance does not resolve a completed owned create operation.', 'CONFLICT', {
        branchId: branch.id,
        operationId,
      })
    }
  }
}
