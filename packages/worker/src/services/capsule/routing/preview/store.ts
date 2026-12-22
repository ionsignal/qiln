import { and, asc, eq, inArray, isNotNull, isNull } from 'drizzle-orm'
import {
  CapsuleOperationNonterminalStatusValues,
  digestCapsuleRouteConfiguration,
  verifyCapsuleRouteApplicationPin,
  type CapsulePersistence,
  type CapsulePreviewFailureCode,
  type CapsuleRouteApplicationPin,
  type CapsuleRouteVerificationEvidence,
  type CapsuleTables,
  type CapsuleTransaction,
} from '@qiln/core/server'
import { readPins } from '../../pins'
import { lockCapsule } from '../../locks'
import { IncusError } from '../../../../errors'
import { toJsonObject } from '../../persistence/json'
import { createFailureDetails, failureMessageFromUnknown } from '../../failures'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type { PreviewAdmission, PreviewCapsule, PreviewIdentity, PreviewPlan, PreviewRecord } from './types'

type PreviewStatus = PreviewRecord['status']
type SkipReason = Extract<PreviewAdmission, { kind: 'skipped' }>['reason']
type CapsuleRow = CapsuleTables['capsules']['$inferSelect']

type PreviewUpdate = Partial<
  Omit<
    PreviewRecord,
    | 'id'
    | 'ownerId'
    | 'capsuleId'
    | 'applicationName'
    | 'applicationPin'
    | 'host'
    | 'providerRouteId'
    | 'createdAt'
    | 'updatedAt'
  >
>

const LIVE: readonly PreviewStatus[] = ['verifying', 'active', 'degraded']
const APPLYABLE: readonly PreviewStatus[] = ['inactive', ...LIVE]
const INACTIVATABLE: readonly PreviewStatus[] = ['inactive', 'applying', 'removing', ...LIVE]

const NO_PENDING = {
  pendingRuntimeIp: null,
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

/**
 * The transition selects the public catalog code. The raw message and
 * normalized diagnostics remain server-side.
 */
function failure(
  code: CapsulePreviewFailureCode,
  error: unknown,
  context: Record<string, unknown>,
  fallback: string,
  now: Date,
): PreviewUpdate {
  return {
    failureCode: code,
    failureMessage: failureMessageFromUnknown(error, fallback),
    failureDetails: toJsonObject(createFailureDetails(error, context) ?? { context }, 'preview failure details'),
    failureAt: now,
  }
}

function notFound(previewId: string): IncusError {
  return new IncusError('Preview was not found.', 'NOT_FOUND', { previewId })
}

function assertStatus(preview: PreviewRecord, allowed: readonly PreviewStatus[]): void {
  if (!allowed.includes(preview.status)) {
    throw new IncusError('Preview cannot make this transition from its current status.', 'CONFLICT', {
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
    digestCapsuleRouteConfiguration(plan.configuration) !== plan.configurationDigest
  ) {
    throw new IncusError('Preview Caddy plan does not match durable preview identity.', 'CONFLICT', {
      previewId: preview.id,
      capsuleId: preview.capsuleId,
      applicationName: preview.applicationName,
    })
  }
}

/**
 * Durable capsule-preview persistence.
 *
 * Every write acquires the capsule lock before the preview row, so it cannot
 * deadlock with capsule lifecycle or runtime transitions. Transitions also
 * guard on the observed status and `updatedAt`, so a stale observation never
 * overwrites newer durable state. Status and configuration check constraints
 * reject updates that lack the required pending or current evidence.
 *
 * Provider calls never run inside these transactions.
 */
export class PreviewRepository<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(private readonly persistence: CapsulePersistence<TDatabase, TTables>) {}

  public async capsules(): Promise<PreviewCapsule[]> {
    const { capsules, capsuleOperations } = this.persistence.tables
    const db = this.persistence.db
    const [rows, operations] = await Promise.all([
      db
        .select({
          id: capsules.id,
          ownerId: capsules.ownerId,
          lifecycleStatus: capsules.lifecycleStatus,
          runtimeStatus: capsules.runtimeStatus,
          runtimeIp: capsules.runtimeIp,
        })
        .from(capsules)
        .orderBy(asc(capsules.ownerId), asc(capsules.id)),
      db
        .select({ capsuleId: capsuleOperations.capsuleId })
        .from(capsuleOperations)
        .where(inArray(capsuleOperations.status, CapsuleOperationNonterminalStatusValues)),
    ])
    const blocked = new Set(operations.map(operation => operation.capsuleId))
    return rows.map(row => ({ ...row, operationBlocked: blocked.has(row.id) }))
  }

  public async previews(): Promise<PreviewRecord[]> {
    const previews = this.persistence.tables.capsulePreviews
    return await this.persistence.db
      .select()
      .from(previews)
      .orderBy(asc(previews.ownerId), asc(previews.capsuleId), asc(previews.applicationName))
  }

  public async pins(capsuleId: string) {
    const capsules = this.persistence.tables.capsules
    const [capsule] = await this.persistence.db
      .select({ id: capsules.id, blueprintPin: capsules.blueprintPin, rootfsImagePin: capsules.rootfsImagePin })
      .from(capsules)
      .where(eq(capsules.id, capsuleId))
      .limit(1)
    if (!capsule) {
      throw new IncusError('Preview capsule was not found.', 'NOT_FOUND', { capsuleId })
    }
    return readPins(capsule)
  }

  /**
   * Allocates preview identity under the capsule lock. Application, hostname,
   * and provider route identity cannot be rewritten after allocation. Expected
   * eligibility changes skip allocation without classifying an existing
   * preview as uncertain.
   */
  public async ensure(
    capsule: PreviewCapsule,
    application: CapsuleRouteApplicationPin,
    identity: PreviewIdentity,
  ): Promise<PreviewAdmission> {
    const pin = verifyCapsuleRouteApplicationPin(application)
    const previews = this.persistence.tables.capsulePreviews
    return await this.persistence.db.transaction(async (tx): Promise<PreviewAdmission> => {
      const locked = await lockCapsule<TDatabase>(tx, this.persistence.tables, capsule.ownerId, capsule.id)
      const [existing] = await tx
        .select()
        .from(previews)
        .where(and(eq(previews.capsuleId, capsule.id), eq(previews.applicationName, pin.application.name)))
        .for('update')
        .limit(1)
      if (
        existing &&
        (existing.host !== identity.host ||
          existing.providerRouteId !== identity.providerRouteId ||
          verifyCapsuleRouteApplicationPin(existing.applicationPin).digest !== pin.digest)
      ) {
        throw new IncusError('Existing preview identity conflicts with the capsule pins.', 'CONFLICT', {
          previewId: existing.id,
          capsuleId: capsule.id,
          applicationName: pin.application.name,
        })
      }
      const reason = await this.skipReason(tx, locked, capsule.runtimeIp, existing)
      if (reason) {
        return { kind: 'skipped', reason }
      }
      if (existing) {
        return { kind: 'proceed', preview: existing }
      }
      const [created] = await tx
        .insert(previews)
        .values({
          ownerId: capsule.ownerId,
          capsuleId: capsule.id,
          applicationName: pin.application.name,
          applicationPin: pin,
          host: identity.host,
          providerRouteId: identity.providerRouteId,
        })
        .returning()
      return { kind: 'proceed', preview: created }
    })
  }

  /**
   * Returns every preview of the capsule so the caller can withdraw routes that
   * were already marked by an earlier request.
   */
  public async withdraw(ownerId: string, capsuleId: string): Promise<PreviewRecord[]> {
    const previews = this.persistence.tables.capsulePreviews
    return await this.persistence.db.transaction(async tx => {
      await lockCapsule<TDatabase>(tx, this.persistence.tables, ownerId, capsuleId)
      const now = new Date()
      await tx
        .update(previews)
        .set({ withdrawalRequestedAt: now, updatedAt: now })
        .where(and(eq(previews.capsuleId, capsuleId), isNull(previews.withdrawalRequestedAt)))
      return await tx
        .select()
        .from(previews)
        .where(eq(previews.capsuleId, capsuleId))
        .orderBy(asc(previews.applicationName), asc(previews.id))
    })
  }

  public async resume(ownerId: string, capsuleId: string): Promise<void> {
    const previews = this.persistence.tables.capsulePreviews
    await this.persistence.db.transaction(async tx => {
      await lockCapsule<TDatabase>(tx, this.persistence.tables, ownerId, capsuleId)
      await tx
        .update(previews)
        .set({ withdrawalRequestedAt: null, updatedAt: new Date() })
        .where(and(eq(previews.capsuleId, capsuleId), isNotNull(previews.withdrawalRequestedAt)))
    })
  }

  /**
   * Records apply intent before the caller contacts Caddy. Pending configuration
   * is kept beside the current one so an interrupted replacement never erases
   * authority over an already-active route.
   */
  public async apply(id: string, plan: PreviewPlan): Promise<PreviewAdmission> {
    return await this.persistence.db.transaction(async (tx): Promise<PreviewAdmission> => {
      const { capsule, preview } = await this.lock(tx, id)
      assertPlan(preview, plan)
      const reason = await this.skipReason(tx, capsule, plan.runtimeIp, preview)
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
            ...failure('PREVIEW_ROUTE_REJECTED', error, context, 'Preview Caddy application was rejected.', now),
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
      ...failure('PREVIEW_ROUTE_REJECTED', error, context, 'Preview Caddy removal was rejected.', now),
    }))
  }

  public inactive(id: string): Promise<PreviewRecord> {
    return this.transition(id, INACTIVATABLE, () => INACTIVE)
  }

  public active(id: string, evidence: CapsuleRouteVerificationEvidence): Promise<PreviewRecord> {
    return this.transition(id, ['verifying', 'degraded'], preview => {
      if (preview.currentConfigurationDigest !== evidence.configurationDigest) {
        throw new IncusError('Preview verification evidence does not match its current configuration.', 'CONFLICT', {
          previewId: id,
          expectedConfigurationDigest: preview.currentConfigurationDigest,
          actualConfigurationDigest: evidence.configurationDigest,
        })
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
      ...failure('PREVIEW_VERIFICATION_FAILED', error, context, 'Preview verification failed.', now),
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
        ...failure('PREVIEW_CLEANUP_REQUIRED', error, context, 'Preview requires manual cleanup.', now),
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
    tx: CapsuleTransaction<TDatabase>,
    preview: PreviewRecord,
    now: Date,
    update: PreviewUpdate,
  ): Promise<PreviewRecord> {
    const previews = this.persistence.tables.capsulePreviews
    const [record] = await tx
      .update(previews)
      .set({ ...update, updatedAt: now })
      .where(
        and(eq(previews.id, preview.id), eq(previews.status, preview.status), eq(previews.updatedAt, preview.updatedAt)),
      )
      .returning()
    if (!record) {
      throw new IncusError('Preview changed during its transition.', 'CONFLICT', {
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
    tx: CapsuleTransaction<TDatabase>,
    capsule: CapsuleRow,
    runtimeIp: string | null,
    preview?: PreviewRecord,
  ): Promise<SkipReason | null> {
    const operations = this.persistence.tables.capsuleOperations
    const [operation] = await tx
      .select({ id: operations.id })
      .from(operations)
      .where(and(eq(operations.capsuleId, capsule.id), inArray(operations.status, CapsuleOperationNonterminalStatusValues)))
      .limit(1)
    if (operation) {
      return 'operation_blocked'
    }
    if (capsule.lifecycleStatus !== 'active') {
      return 'lifecycle_changed'
    }
    if (capsule.runtimeStatus !== 'online' || runtimeIp === null || capsule.runtimeIp !== runtimeIp) {
      return 'runtime_changed'
    }
    if (preview?.withdrawalRequestedAt) {
      return 'withdrawal_requested'
    }
    return null
  }

  /**
   * Discovers the owning capsule with an unlocked identity read, then locks
   * capsule → preview. Identity columns are immutable, so the locked row cannot
   * disagree with the capsule that was locked for it.
   */
  private async lock(
    tx: CapsuleTransaction<TDatabase>,
    id: string,
  ): Promise<{ capsule: CapsuleRow; preview: PreviewRecord }> {
    const previews = this.persistence.tables.capsulePreviews
    const [identity] = await tx
      .select({ ownerId: previews.ownerId, capsuleId: previews.capsuleId })
      .from(previews)
      .where(eq(previews.id, id))
      .limit(1)
    if (!identity) {
      throw notFound(id)
    }
    const capsule = await lockCapsule<TDatabase>(tx, this.persistence.tables, identity.ownerId, identity.capsuleId)
    const [preview] = await tx.select().from(previews).where(eq(previews.id, id)).for('update').limit(1)
    if (!preview) {
      throw notFound(id)
    }
    return { capsule, preview }
  }
}
