import { and, eq, inArray } from 'drizzle-orm'
import {
  SshAccessBlockReason,
  SshAccessState,
  SshCapsuleAccessSummarySchema,
  SshGrantStatus,
  SshTicketStatus,
  type SshAccessInitializationReason,
  type SshAccessMutationOutput,
  type SshAccessRevokeInput,
  type SshCapsuleAccessSummary,
} from '@qiln/core/server'
import { sshConflict, sshNotFound, toIsoTimestamp, toNullableIsoTimestamp } from './errors'
import type { SshDatabaseTransaction, SshPersistence } from '../db/persistence'
import type { SshRelayCoordinator } from './relays'
import type { SshAuthorizedKeysSyncDispatcher } from './sync'

type AccessRow = SshPersistence['tables']['sshCapsuleAccess']['$inferSelect']
type CapsuleRow = SshPersistence['tables']['capsules']['$inferSelect']

export class SshAccessService {
  private readonly db: SshPersistence['db']
  private readonly tables: SshPersistence['tables']

  constructor(
    persistence: SshPersistence,
    private readonly relays: SshRelayCoordinator,
    private readonly authorizedKeysSync: SshAuthorizedKeysSyncDispatcher,
  ) {
    this.db = persistence.db
    this.tables = persistence.tables
  }

  public async initializeBlocked(
    ownerUserId: string,
    capsuleId: string,
    reason: SshAccessInitializationReason,
  ): Promise<SshAccessMutationOutput> {
    return await this.db.transaction(async tx => {
      const capsule = await this.lockOwnedCapsule(tx, ownerUserId, capsuleId)
      const existing = await this.lockAccess(tx, capsuleId)
      if (existing) {
        if (existing.state !== SshAccessState.BLOCKED || existing.blockReason !== reason) {
          throw sshConflict('The capsule SSH access fence has already been initialized with different state.', {
            capsuleId,
            state: existing.state,
            blockReason: existing.blockReason,
          })
        }
        return {
          access: this.summary(existing, capsule),
          changed: false,
          revocation: null,
        }
      }
      const created = await this.block(tx, capsuleId, reason)
      return {
        access: this.summary(created, capsule),
        changed: true,
        revocation: null,
      }
    })
  }

  public async enable(ownerUserId: string, capsuleId: string): Promise<SshAccessMutationOutput> {
    const { sshCapsuleAccess } = this.tables
    const output = await this.db.transaction(async tx => {
      const capsule = await this.lockOwnedCapsule(tx, ownerUserId, capsuleId)
      const access = await this.lockAccess(tx, capsuleId)
      if (!access) {
        throw sshConflict('The capsule SSH access fence has not been initialized.', {
          capsuleId,
        })
      }
      if (capsule.lifecycleStatus !== 'active' || capsule.runtimeStatus !== 'online') {
        throw sshConflict('SSH access can be enabled only after the capsule is confirmed online.', {
          capsuleId,
          lifecycleStatus: capsule.lifecycleStatus,
          runtimeStatus: capsule.runtimeStatus,
        })
      }
      if (access.state === SshAccessState.ENABLED) {
        return {
          access: this.summary(access, capsule),
          changed: false,
          revocation: null,
        }
      }
      const now = new Date()
      const [enabled] = await tx
        .update(sshCapsuleAccess)
        .set({
          state: SshAccessState.ENABLED,
          blockReason: null,
          enabledAt: now,
          updatedAt: now,
        })
        .where(eq(sshCapsuleAccess.capsuleId, capsuleId))
        .returning()
      if (!enabled) {
        throw sshConflict('Capsule SSH access enablement conflicted with another state transition.', {
          capsuleId,
        })
      }
      return {
        access: this.summary(enabled, capsule),
        changed: true,
        revocation: null,
      }
    })
    // Keys are published only while the fence is enabled, so enabling must
    // deliver them. Synchronization is idempotent and never authorizes access.
    this.authorizedKeysSync.scheduleCapsule(ownerUserId, capsuleId)
    return output
  }

  /**
   * Blocks access and closes tickets and relays. Capsule destruction also
   * retires grants. A missing fence is inserted blocked so the lifecycle safety
   * path always fails closed.
   */
  public async revoke(ownerUserId: string, input: SshAccessRevokeInput): Promise<SshAccessMutationOutput> {
    const { capsuleId, reason } = input
    const { sshCapsuleGrants, sshTickets } = this.tables
    const committed = await this.db.transaction(async tx => {
      const capsule = await this.lockOwnedCapsule(tx, ownerUserId, capsuleId)
      if (input.reason === SshAccessBlockReason.CAPSULE_DESTROY) {
        await this.assertRunningDestroy(tx, capsule, input.operationId)
      }
      const existing = await this.lockAccess(tx, capsuleId)
      const access =
        existing?.state === SshAccessState.BLOCKED && existing.blockReason === reason
          ? existing
          : await this.block(tx, capsuleId, reason)
      const now = new Date()
      // Grants are administrator authorization and survive a stop or snapshot,
      // which only block access. Only capsule destruction retires them here.
      const revokedGrants =
        reason === SshAccessBlockReason.CAPSULE_DESTROY
          ? await tx
              .update(sshCapsuleGrants)
              .set({
                status: SshGrantStatus.REVOKED,
                revokedByUserId: null,
                revokedAt: now,
              })
              .where(
                and(eq(sshCapsuleGrants.capsuleId, capsuleId), eq(sshCapsuleGrants.status, SshGrantStatus.ACTIVE)),
              )
              .returning({
                id: sshCapsuleGrants.id,
              })
          : []
      const revokedTickets = await tx
        .update(sshTickets)
        .set({
          status: SshTicketStatus.REVOKED,
          revokedAt: now,
        })
        .where(
          and(
            eq(sshTickets.capsuleId, capsuleId),
            inArray(sshTickets.status, [SshTicketStatus.ISSUED, SshTicketStatus.REDEEMED]),
          ),
        )
        .returning({
          id: sshTickets.id,
        })
      // A prior attempt may have committed blocking but failed to confirm
      // closure. Repeated revocation must still select outstanding relays.
      const relayIds = await this.relays.markCapsuleRelaysClosing(tx, capsuleId, reason)
      return {
        capsule,
        access,
        relayIds,
        revokedGrantCount: revokedGrants.length,
        revokedTicketCount: revokedTickets.length,
        changed: access !== existing || revokedGrants.length > 0 || revokedTickets.length > 0 || relayIds.length > 0,
      }
    })
    const closedRelayCount = await this.relays.confirmRelayClosures(committed.relayIds)
    if (reason === SshAccessBlockReason.CAPSULE_STOP) {
      // The still-running capsule would otherwise keep every bound key. A
      // failure here leaves access blocked and fails the stop before provider work.
      await this.authorizedKeysSync.syncCapsule(ownerUserId, capsuleId)
    }
    return {
      access: this.summary(committed.access, committed.capsule),
      changed: committed.changed,
      revocation: {
        revokedGrantCount: committed.revokedGrantCount,
        revokedTicketCount: committed.revokedTicketCount,
        closedRelayCount,
        relayClosureConfirmed: true,
      },
    }
  }

  /**
   * Owner-scoped read of the access fence. A capsule without a fence is not
   * found rather than reported as blocked, so absence stays distinguishable.
   */
  public async get(ownerUserId: string, capsuleId: string): Promise<SshCapsuleAccessSummary> {
    const { capsules, sshCapsuleAccess } = this.tables
    const [record] = await this.db
      .select({
        access: sshCapsuleAccess,
        capsule: {
          id: capsules.id,
          name: capsules.name,
        },
      })
      .from(capsules)
      .innerJoin(sshCapsuleAccess, eq(sshCapsuleAccess.capsuleId, capsules.id))
      .where(and(eq(capsules.id, capsuleId), eq(capsules.ownerId, ownerUserId)))
      .limit(1)
    if (!record) {
      throw sshNotFound('SSH access state was not found for this capsule.', {
        capsuleId,
      })
    }
    return this.summary(record.access, record.capsule)
  }

  /**
   * The caller already holds the capsule lock. Destruction revocation is
   * authorized only by the persisted running destroy operation of that capsule.
   */
  private async assertRunningDestroy(
    tx: SshDatabaseTransaction,
    capsule: CapsuleRow,
    operationId: string,
  ): Promise<void> {
    const { capsuleOperations } = this.tables
    const [operation] = await tx
      .select()
      .from(capsuleOperations)
      .where(
        and(
          eq(capsuleOperations.id, operationId),
          eq(capsuleOperations.ownerId, capsule.ownerId),
          eq(capsuleOperations.capsuleId, capsule.id),
        ),
      )
      .for('update')
      .limit(1)
    if (
      !operation ||
      operation.type !== 'destroy' ||
      operation.status !== 'running' ||
      operation.executionStartedAt === null ||
      operation.completedAt !== null ||
      operation.failedAt !== null ||
      operation.failureCode !== null ||
      operation.failureMessage !== null ||
      operation.failureDetails !== null ||
      capsule.lifecycleStatus !== 'destroying' ||
      capsule.destroyedAt !== null
    ) {
      throw sshConflict('Capsule SSH destruction revocation requires a running owned destroy operation.', {
        capsuleId: capsule.id,
        operationId,
      })
    }
  }

  private async block(tx: SshDatabaseTransaction, capsuleId: string, reason: SshAccessBlockReason): Promise<AccessRow> {
    const { sshCapsuleAccess } = this.tables
    const now = new Date()
    const [access] = await tx
      .insert(sshCapsuleAccess)
      .values({
        capsuleId,
        state: SshAccessState.BLOCKED,
        blockReason: reason,
        blockedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: sshCapsuleAccess.capsuleId,
        set: {
          state: SshAccessState.BLOCKED,
          blockReason: reason,
          blockedAt: now,
          updatedAt: now,
        },
      })
      .returning()
    if (!access) {
      throw sshConflict('Failed to block the capsule SSH access fence.', {
        capsuleId,
      })
    }
    return access
  }

  private async lockAccess(tx: SshDatabaseTransaction, capsuleId: string): Promise<AccessRow | undefined> {
    const { sshCapsuleAccess } = this.tables
    const [access] = await tx
      .select()
      .from(sshCapsuleAccess)
      .where(eq(sshCapsuleAccess.capsuleId, capsuleId))
      .for('update')
      .limit(1)
    return access
  }

  private async lockOwnedCapsule(tx: SshDatabaseTransaction, ownerUserId: string, capsuleId: string) {
    const { capsules } = this.tables
    const [capsule] = await tx
      .select()
      .from(capsules)
      .where(and(eq(capsules.id, capsuleId), eq(capsules.ownerId, ownerUserId)))
      .for('update')
      .limit(1)
    if (!capsule) {
      throw sshNotFound('Capsule not found or access denied.', {
        capsuleId,
      })
    }
    return capsule
  }

  private summary(access: AccessRow, capsule: Pick<CapsuleRow, 'id' | 'name'>): SshCapsuleAccessSummary {
    return SshCapsuleAccessSummarySchema.parse({
      capsuleId: capsule.id,
      capsuleName: capsule.name,
      state: access.state,
      blockReason: access.blockReason,
      enabledAt: toNullableIsoTimestamp(access.enabledAt, 'enabledAt', capsule.id),
      blockedAt: toNullableIsoTimestamp(access.blockedAt, 'blockedAt', capsule.id),
      createdAt: toIsoTimestamp(access.createdAt, 'createdAt', capsule.id),
      updatedAt: toIsoTimestamp(access.updatedAt, 'updatedAt', capsule.id),
    })
  }
}
