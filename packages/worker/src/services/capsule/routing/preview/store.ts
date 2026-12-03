import { and, asc, eq, inArray, isNotNull, isNull } from 'drizzle-orm'
import {
  CapsuleOperationStatus,
  digestCapsuleRouteConfiguration,
  verifyCapsuleRouteApplicationPin,
  type CapsulePersistence,
  type CapsuleRouteApplicationPin,
  type CapsuleRouteVerificationEvidence,
  type CapsuleTables,
} from '@qiln/core/server'
import { IncusError } from '../../../../errors'
import { createFailureDetails, failureCodeFromUnknown, failureMessageFromUnknown } from '../../failures'
import { toJsonObject } from '../../persistence/json'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type { PreviewAdmission, PreviewBranch, PreviewIdentity, PreviewPlan, PreviewRecord } from './types'

type Transaction<TDatabase extends PostgresJsDatabase> = Parameters<Parameters<TDatabase['transaction']>[0]>[0]
type PreviewStatus = PreviewRecord['status']
type SkipReason = Extract<PreviewAdmission, { kind: 'skipped' }>['reason']

/**
 * Identity columns never change after allocation, and `write` owns `updatedAt`.
 */
type PreviewUpdate = Partial<
  Omit<
    PreviewRecord,
    | 'id'
    | 'ownerId'
    | 'capsuleId'
    | 'branchId'
    | 'applicationName'
    | 'applicationPin'
    | 'host'
    | 'providerRouteId'
    | 'createdAt'
    | 'updatedAt'
  >
>

interface PreviewScope {
  capsule: { id: string; lifecycleStatus: PreviewBranch['lifecycleStatus']; archivedAt: Date | null }
  branch: { status: PreviewBranch['status']; runtimeIp: string | null }
}

const NONTERMINAL_OPERATION_STATUSES = [CapsuleOperationStatus.ACCEPTED, CapsuleOperationStatus.RUNNING] as const
const LIVE: readonly PreviewStatus[] = ['verifying', 'active', 'degraded']
const APPLYABLE: readonly PreviewStatus[] = ['inactive', ...LIVE]
const INACTIVATABLE: readonly PreviewStatus[] = ['inactive', 'applying', 'removing', ...LIVE]

const NO_PENDING = {
  pendingRuntimeIp: null,
  pendingConfigurationKey: null,
  pendingConfigurationDigest: null,
  pendingConfiguration: null,
  applyIntentAt: null,
} satisfies PreviewUpdate

const NO_FAILURE = {
  failureCode: null,
  failureMessage: null,
  failureDetails: null,
  failureAt: null,
} satisfies PreviewUpdate

const INACTIVE: PreviewUpdate = {
  status: 'inactive',
  currentRuntimeIp: null,
  currentConfigurationKey: null,
  currentConfigurationDigest: null,
  currentConfiguration: null,
  ...NO_PENDING,
  appliedAt: null,
  verificationIntentAt: null,
  verificationEvidence: null,
  verifiedAt: null,
  removeIntentAt: null,
  ...NO_FAILURE,
}

function failure(error: unknown, context: Record<string, unknown>, fallback: string, now: Date): PreviewUpdate {
  return {
    failureCode: failureCodeFromUnknown(error),
    failureMessage: failureMessageFromUnknown(error, fallback),
    failureDetails: toJsonObject(createFailureDetails(error, context) ?? { context }, 'branch preview failure details'),
    failureAt: now,
  }
}

function notFound(previewId: string): IncusError {
  return new IncusError('Branch preview was not found.', 'NOT_FOUND', { previewId })
}

function assertStatus(preview: PreviewRecord, allowed: readonly PreviewStatus[]): void {
  if (!allowed.includes(preview.status)) {
    throw new IncusError('Branch preview cannot make this transition from its current status.', 'CONFLICT', {
      previewId: preview.id,
      status: preview.status,
      allowed,
    })
  }
}

function assertPlan(preview: PreviewRecord, plan: PreviewPlan): void {
  if (
    preview.id !== plan.previewId ||
    preview.host !== plan.host ||
    preview.providerRouteId !== plan.providerRouteId ||
    plan.configurationKey !== plan.providerRouteId ||
    digestCapsuleRouteConfiguration(plan.configuration) !== plan.configurationDigest
  ) {
    throw new IncusError('Preview Caddy plan does not match durable preview identity.', 'CONFLICT', {
      previewId: preview.id,
      branchId: preview.branchId,
      applicationName: preview.applicationName,
    })
  }
}

/**
 * Durable branch-preview persistence.
 *
 * Every write acquires capsule → branch → preview row locks in that order, so it
 * cannot deadlock with capsule or branch lifecycle transitions. Transitions also
 * guard on the observed status and `updatedAt`, so a stale observation never
 * overwrites newer durable state. Status and configuration check constraints
 * reject updates that lack the required pending or current evidence.
 *
 * Provider calls never run inside these transactions.
 */
export class PreviewStore<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(private readonly persistence: CapsulePersistence<TDatabase, TTables>) {}

  public async branches(): Promise<PreviewBranch[]> {
    const { capsules, capsuleBranches, capsuleOperations } = this.persistence.tables
    const db = this.persistence.db
    const [branches, operations] = await Promise.all([
      db
        .select({
          id: capsuleBranches.id,
          ownerId: capsuleBranches.ownerId,
          capsuleId: capsuleBranches.capsuleId,
          name: capsuleBranches.name,
          status: capsuleBranches.status,
          runtimeIp: capsuleBranches.runtimeIp,
          lifecycleStatus: capsules.lifecycleStatus,
          archivedAt: capsules.archivedAt,
        })
        .from(capsuleBranches)
        .innerJoin(capsules, eq(capsules.id, capsuleBranches.capsuleId))
        .orderBy(asc(capsuleBranches.ownerId), asc(capsuleBranches.id)),
      db
        .select({ capsuleId: capsuleOperations.capsuleId })
        .from(capsuleOperations)
        .where(inArray(capsuleOperations.status, NONTERMINAL_OPERATION_STATUSES)),
    ])
    const blocked = new Set(operations.map(operation => operation.capsuleId))
    return branches.map(branch => ({ ...branch, operationBlocked: blocked.has(branch.capsuleId) }))
  }

  public async previews(): Promise<PreviewRecord[]> {
    const previews = this.persistence.tables.capsuleBranchPreviews
    return await this.persistence.db
      .select()
      .from(previews)
      .orderBy(asc(previews.ownerId), asc(previews.branchId), asc(previews.applicationName))
  }

  public async branch(branchId: string) {
    const branches = this.persistence.tables.capsuleBranches
    const [branch] = await this.persistence.db
      .select({
        id: branches.id,
        ownerId: branches.ownerId,
        capsuleId: branches.capsuleId,
        name: branches.name,
        isRootBranch: branches.isRootBranch,
        blueprintName: branches.blueprintName,
        blueprintDigest: branches.blueprintDigest,
        cpu: branches.cpu,
        memory: branches.memory,
        resourceInventoryDigest: branches.resourceInventoryDigest,
      })
      .from(branches)
      .where(eq(branches.id, branchId))
      .limit(1)
    if (!branch) {
      throw new IncusError('Preview branch was not found.', 'NOT_FOUND', { branchId })
    }
    return branch
  }

  /**
   * Allocates preview identity under the capsule and branch locks. Application,
   * hostname, and provider route identity cannot be rewritten after allocation.
   * Expected eligibility changes skip allocation without classifying an existing
   * preview as uncertain.
   */
  public async ensure(
    branch: PreviewBranch,
    application: CapsuleRouteApplicationPin,
    identity: PreviewIdentity,
  ): Promise<PreviewAdmission> {
    const pin = verifyCapsuleRouteApplicationPin(application)
    const previews = this.persistence.tables.capsuleBranchPreviews
    return await this.persistence.db.transaction(async (tx): Promise<PreviewAdmission> => {
      const scope = await this.lockBranch(tx, branch.ownerId, branch.capsuleId, branch.id)
      const [existing] = await tx
        .select()
        .from(previews)
        .where(and(eq(previews.branchId, branch.id), eq(previews.applicationName, pin.application.name)))
        .for('update')
        .limit(1)
      if (
        existing &&
        (existing.host !== identity.host ||
          existing.providerRouteId !== identity.providerRouteId ||
          verifyCapsuleRouteApplicationPin(existing.applicationPin).digest !== pin.digest)
      ) {
        throw new IncusError(
          'Existing branch preview identity conflicts with historical branch provenance.',
          'CONFLICT',
          {
            previewId: existing.id,
            branchId: branch.id,
            applicationName: pin.application.name,
          },
        )
      }
      const reason = await this.skipReason(tx, scope, branch.runtimeIp, existing)
      if (reason) {
        return { kind: 'skipped', reason }
      }
      if (existing) {
        return { kind: 'proceed', preview: existing }
      }
      const [created] = await tx
        .insert(previews)
        .values({
          ownerId: branch.ownerId,
          capsuleId: branch.capsuleId,
          branchId: branch.id,
          applicationName: pin.application.name,
          applicationPin: pin,
          host: identity.host,
          providerRouteId: identity.providerRouteId,
        })
        .returning()
      if (!created) {
        throw new IncusError('Failed to create durable branch preview state.', 'API_ERROR', {
          branchId: branch.id,
          applicationName: pin.application.name,
        })
      }
      return { kind: 'proceed', preview: created }
    })
  }

  /**
   * Returns every preview of the branch so the caller can withdraw routes that
   * were already marked by an earlier request.
   */
  public async withdraw(ownerId: string, capsuleId: string, branchId: string): Promise<PreviewRecord[]> {
    const previews = this.persistence.tables.capsuleBranchPreviews
    return await this.persistence.db.transaction(async tx => {
      await this.lockBranch(tx, ownerId, capsuleId, branchId)
      const now = new Date()
      await tx
        .update(previews)
        .set({ withdrawalRequestedAt: now, updatedAt: now })
        .where(and(eq(previews.branchId, branchId), isNull(previews.withdrawalRequestedAt)))
      return await tx
        .select()
        .from(previews)
        .where(eq(previews.branchId, branchId))
        .orderBy(asc(previews.applicationName), asc(previews.id))
    })
  }

  public async resume(ownerId: string, capsuleId: string, branchId: string): Promise<void> {
    const previews = this.persistence.tables.capsuleBranchPreviews
    await this.persistence.db.transaction(async tx => {
      await this.lockBranch(tx, ownerId, capsuleId, branchId)
      await tx
        .update(previews)
        .set({ withdrawalRequestedAt: null, updatedAt: new Date() })
        .where(and(eq(previews.branchId, branchId), isNotNull(previews.withdrawalRequestedAt)))
    })
  }

  /**
   * Records apply intent before the caller contacts Caddy. Pending configuration
   * is kept beside the current one so an interrupted replacement never erases
   * authority over an already-active route.
   */
  public async apply(id: string, plan: PreviewPlan): Promise<PreviewAdmission> {
    return await this.persistence.db.transaction(async (tx): Promise<PreviewAdmission> => {
      const scope = await this.lock(tx, id)
      const { preview } = scope
      assertPlan(preview, plan)
      const reason = await this.skipReason(tx, scope, plan.runtimeIp, preview)
      if (reason) {
        return { kind: 'skipped', reason }
      }
      assertStatus(preview, APPLYABLE)
      const now = new Date()
      return {
        kind: 'proceed',
        preview: await this.write(tx, preview, now, {
          status: 'applying',
          pendingRuntimeIp: plan.runtimeIp,
          pendingConfigurationKey: plan.configurationKey,
          pendingConfigurationDigest: plan.configurationDigest,
          pendingConfiguration: plan.configuration,
          applyIntentAt: now,
          removeIntentAt: null,
          ...NO_FAILURE,
        }),
      }
    })
  }

  public applied(id: string): Promise<PreviewRecord> {
    return this.transition(id, ['applying'], (preview, now) => ({
      status: 'verifying',
      currentRuntimeIp: preview.pendingRuntimeIp,
      currentConfigurationKey: preview.pendingConfigurationKey,
      currentConfigurationDigest: preview.pendingConfigurationDigest,
      currentConfiguration: preview.pendingConfiguration,
      ...NO_PENDING,
      appliedAt: now,
      verificationIntentAt: now,
      verificationEvidence: null,
      verifiedAt: null,
      removeIntentAt: null,
      ...NO_FAILURE,
    }))
  }

  public rejectApply(id: string, error: unknown, context: Record<string, unknown>): Promise<PreviewRecord> {
    return this.transition(id, ['applying'], (preview, now) =>
      preview.currentRuntimeIp === null
        ? INACTIVE
        : {
            status: 'degraded',
            ...NO_PENDING,
            verificationIntentAt: now,
            verificationEvidence: null,
            verifiedAt: null,
            ...failure(error, context, 'Branch preview Caddy application was rejected.', now),
          },
    )
  }

  public removing(id: string): Promise<PreviewRecord> {
    return this.transition(id, LIVE, (_, now) => ({
      status: 'removing',
      removeIntentAt: now,
      ...NO_FAILURE,
    }))
  }

  public rejectRemoval(id: string, error: unknown, context: Record<string, unknown>): Promise<PreviewRecord> {
    return this.transition(id, ['removing'], (_, now) => ({
      status: 'degraded',
      verificationIntentAt: now,
      verificationEvidence: null,
      verifiedAt: null,
      removeIntentAt: null,
      ...failure(error, context, 'Branch preview Caddy removal was rejected.', now),
    }))
  }

  public inactive(id: string): Promise<PreviewRecord> {
    return this.transition(id, INACTIVATABLE, () => INACTIVE)
  }

  public active(id: string, evidence: CapsuleRouteVerificationEvidence): Promise<PreviewRecord> {
    return this.transition(id, ['verifying', 'degraded'], preview => {
      if (preview.currentConfigurationDigest !== evidence.configurationDigest) {
        throw new IncusError(
          'Branch preview verification evidence does not match its current configuration.',
          'CONFLICT',
          {
            previewId: id,
            expectedConfigurationDigest: preview.currentConfigurationDigest,
            actualConfigurationDigest: evidence.configurationDigest,
          },
        )
      }
      return {
        status: 'active',
        verificationEvidence: evidence,
        verifiedAt: new Date(evidence.verifiedAt),
        ...NO_FAILURE,
      }
    })
  }

  public degraded(id: string, error: unknown, context: Record<string, unknown>): Promise<PreviewRecord> {
    return this.transition(id, LIVE, (_, now) => ({
      status: 'degraded',
      verificationIntentAt: now,
      verificationEvidence: null,
      verifiedAt: null,
      ...failure(error, context, 'Branch preview verification failed.', now),
    }))
  }

  /**
   * Fails closed only while the preview still matches the caller's observation.
   * A stale attempt cannot overwrite a newer inactive, recovered, active, or
   * degraded state.
   */
  public async cleanup(
    observed: PreviewRecord,
    error: unknown,
    context: Record<string, unknown>,
  ): Promise<{ preview: PreviewRecord; changed: boolean }> {
    return await this.persistence.db.transaction(async tx => {
      const { preview } = await this.lock(tx, observed.id)
      if (
        preview.status === 'cleanup_required' ||
        preview.status !== observed.status ||
        preview.updatedAt.getTime() !== observed.updatedAt.getTime()
      ) {
        return { preview, changed: false }
      }
      const now = new Date()
      const record = await this.write(tx, preview, now, {
        status: 'cleanup_required',
        ...failure(error, context, 'Branch preview requires manual cleanup.', now),
      })
      return { preview: record, changed: true }
    })
  }

  private async transition(
    id: string,
    from: readonly PreviewStatus[],
    update: (preview: PreviewRecord, now: Date) => PreviewUpdate,
  ): Promise<PreviewRecord> {
    return await this.persistence.db.transaction(async tx => {
      const { preview } = await this.lock(tx, id)
      assertStatus(preview, from)
      const now = new Date()
      return await this.write(tx, preview, now, update(preview, now))
    })
  }

  private async write(
    tx: Transaction<TDatabase>,
    preview: PreviewRecord,
    now: Date,
    update: PreviewUpdate,
  ): Promise<PreviewRecord> {
    const previews = this.persistence.tables.capsuleBranchPreviews
    const [record] = await tx
      .update(previews)
      .set({ ...update, updatedAt: now })
      .where(
        and(eq(previews.id, preview.id), eq(previews.status, preview.status), eq(previews.updatedAt, preview.updatedAt)),
      )
      .returning()
    if (!record) {
      throw new IncusError('Branch preview changed during its transition.', 'CONFLICT', {
        previewId: preview.id,
        from: preview.status,
        to: update.status,
      })
    }
    return record
  }

  /**
   * The capsule lock serializes operation acceptance with admission, so a
   * candidate cannot proceed after an operation takes ownership of the capsule.
   */
  private async skipReason(
    tx: Transaction<TDatabase>,
    scope: PreviewScope,
    runtimeIp: string | null,
    preview?: PreviewRecord,
  ): Promise<SkipReason | null> {
    const operations = this.persistence.tables.capsuleOperations
    const [operation] = await tx
      .select({ id: operations.id })
      .from(operations)
      .where(
        and(eq(operations.capsuleId, scope.capsule.id), inArray(operations.status, NONTERMINAL_OPERATION_STATUSES)),
      )
      .limit(1)
    if (operation) {
      return 'operation_blocked'
    }
    if (scope.capsule.lifecycleStatus !== 'active' || scope.capsule.archivedAt !== null) {
      return 'lifecycle_changed'
    }
    if (scope.branch.status !== 'online' || runtimeIp === null || scope.branch.runtimeIp !== runtimeIp) {
      return 'runtime_changed'
    }
    if (preview?.withdrawalRequestedAt) {
      return 'withdrawal_requested'
    }
    return null
  }

  /**
   * Discovers the parent rows with an unlocked identity read, then locks capsule
   * → branch → preview. Identity columns are immutable, so the locked row cannot
   * disagree with the parents that were locked for it.
   */
  private async lock(tx: Transaction<TDatabase>, id: string): Promise<PreviewScope & { preview: PreviewRecord }> {
    const previews = this.persistence.tables.capsuleBranchPreviews
    const [identity] = await tx
      .select({ ownerId: previews.ownerId, capsuleId: previews.capsuleId, branchId: previews.branchId })
      .from(previews)
      .where(eq(previews.id, id))
      .limit(1)
    if (!identity) {
      throw notFound(id)
    }
    const scope = await this.lockBranch(tx, identity.ownerId, identity.capsuleId, identity.branchId)
    const [preview] = await tx.select().from(previews).where(eq(previews.id, id)).for('update').limit(1)
    if (!preview) {
      throw notFound(id)
    }
    return { ...scope, preview }
  }

  private async lockBranch(
    tx: Transaction<TDatabase>,
    ownerId: string,
    capsuleId: string,
    branchId: string,
  ): Promise<PreviewScope> {
    const { capsules, capsuleBranches } = this.persistence.tables
    const [capsule] = await tx
      .select({ id: capsules.id, lifecycleStatus: capsules.lifecycleStatus, archivedAt: capsules.archivedAt })
      .from(capsules)
      .where(and(eq(capsules.id, capsuleId), eq(capsules.ownerId, ownerId)))
      .for('update')
      .limit(1)
    if (!capsule) {
      throw new IncusError('Preview capsule was not found or access was denied.', 'NOT_FOUND', {
        ownerId,
        capsuleId,
        branchId,
      })
    }
    const [branch] = await tx
      .select({ status: capsuleBranches.status, runtimeIp: capsuleBranches.runtimeIp })
      .from(capsuleBranches)
      .where(
        and(
          eq(capsuleBranches.id, branchId),
          eq(capsuleBranches.ownerId, ownerId),
          eq(capsuleBranches.capsuleId, capsuleId),
        ),
      )
      .for('update')
      .limit(1)
    if (!branch) {
      throw new IncusError('Preview branch was not found or access was denied.', 'NOT_FOUND', {
        ownerId,
        capsuleId,
        branchId,
      })
    }
    return { capsule, branch }
  }
}
