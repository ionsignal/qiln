import { and, asc, eq, type SQL } from 'drizzle-orm'
import {
  SshAccessState,
  SshGrantStatus,
  SshGrantSummarySchema,
  SshPublicKeyStatus,
  type SshGrantSummary,
  type SshOpenSshConfigOutput,
} from '@qiln/core/server'
import { renderOpenSshConfig } from '../openssh'
import { sshConflict, sshForbidden, sshNotFound, toIsoTimestamp, toNullableIsoTimestamp } from './errors'
import { lockAccess, lockCapsule, lockKey, revokeGrants, revokeTickets } from './locks'
import type { SshDatabaseTransaction, SshPersistence, SshPersistenceTables } from '../db/persistence'
import type { SshRelayCoordinator } from './relays'
import type { SshAuthorizedKeysSyncDispatcher } from './sync'
import type { SshPolicyConfig } from './types'

const GRANT_REVOCATION_RELAY_REASON = 'capsule_grant_revoked'

/**
 * Durable conditions under which a grant currently permits access. Callers join
 * the grant's public key, capsule, and access fence.
 */
export function eligibleGrant(tables: SshPersistenceTables): SQL | undefined {
  const { sshPublicKeys, sshCapsuleGrants, sshCapsuleAccess, capsules } = tables
  return and(
    eq(sshCapsuleGrants.status, SshGrantStatus.ACTIVE),
    eq(sshPublicKeys.status, SshPublicKeyStatus.ACTIVE),
    eq(sshPublicKeys.ownerUserId, sshCapsuleGrants.keyOwnerUserId),
    eq(sshCapsuleAccess.state, SshAccessState.ENABLED),
    eq(capsules.ownerId, sshCapsuleGrants.capsuleOwnerUserId),
    eq(capsules.lifecycleStatus, 'active'),
    eq(capsules.runtimeStatus, 'online'),
  )
}

export class SshGrantService {
  private readonly db: SshPersistence['db']
  private readonly tables: SshPersistence['tables']

  constructor(
    persistence: SshPersistence,
    private readonly relays: SshRelayCoordinator,
    private readonly config: SshPolicyConfig,
    private readonly authorizedKeysSync: SshAuthorizedKeysSyncDispatcher,
  ) {
    this.db = persistence.db
    this.tables = persistence.tables
  }

  public async bind(adminUserId: string, publicKeyId: string, capsuleId: string): Promise<SshGrantSummary> {
    const { sshCapsuleGrants } = this.tables
    const summary = await this.db.transaction(async tx => {
      await this.lockAdmin(tx, adminUserId, 'bind an SSH key')
      const key = await lockKey(tx, this.tables, publicKeyId)
      if (!key || key.status !== SshPublicKeyStatus.ACTIVE) {
        throw sshNotFound('An active SSH public key was not found.')
      }
      const capsule = await lockCapsule(tx, this.tables, capsuleId)
      if (!capsule) {
        throw sshNotFound('Capsule not found.')
      }
      const access = await lockAccess(tx, this.tables, capsule.id)
      if (
        capsule.lifecycleStatus !== 'active' ||
        capsule.runtimeStatus !== 'online' ||
        access?.state !== SshAccessState.ENABLED
      ) {
        throw sshConflict('SSH keys may be bound only to an enabled, online capsule.', {
          capsuleId: capsule.id,
          lifecycleStatus: capsule.lifecycleStatus,
          runtimeStatus: capsule.runtimeStatus,
          accessState: access?.state ?? null,
        })
      }
      // The partial unique index is the authority on duplicate active grants.
      const [grant] = await tx
        .insert(sshCapsuleGrants)
        .values({
          publicKeyId: key.id,
          keyOwnerUserId: key.ownerUserId,
          capsuleOwnerUserId: capsule.ownerId,
          capsuleId: capsule.id,
          boundByAdminUserId: adminUserId,
          status: SshGrantStatus.ACTIVE,
        })
        .onConflictDoNothing()
        .returning({ id: sshCapsuleGrants.id })
      if (!grant) {
        throw sshConflict('This SSH key already has an active grant for this capsule.', {
          publicKeyId: key.id,
          capsuleId: capsule.id,
        })
      }
      const [created] = await this.summaries(tx, eq(sshCapsuleGrants.id, grant.id))
      if (!created) {
        throw sshConflict('The SSH capsule grant has incomplete durable identity.')
      }
      return created
    })
    this.authorizedKeysSync.scheduleCapsule(summary.capsuleOwnerUserId, summary.capsuleId)
    return summary
  }

  /**
   * Repeating a revocation preserves its original evidence but still confirms
   * relay closures that an earlier attempt left outstanding.
   */
  public async revoke(adminUserId: string, grantId: string): Promise<SshGrantSummary> {
    const { sshCapsuleGrants, sshTickets } = this.tables
    const { summary, relayIds } = await this.db.transaction(async tx => {
      await this.lockAdmin(tx, adminUserId, 'revoke an SSH capsule grant')
      await revokeGrants(tx, this.tables, eq(sshCapsuleGrants.id, grantId), adminUserId)
      const [summary] = await this.summaries(tx, eq(sshCapsuleGrants.id, grantId))
      if (!summary) {
        throw sshNotFound('SSH capsule grant not found.')
      }
      await revokeTickets(tx, this.tables, eq(sshTickets.grantId, grantId))
      const relayIds = await this.relays.markGrantRelaysClosing(tx, grantId, GRANT_REVOCATION_RELAY_REASON)
      return { summary, relayIds }
    })
    this.authorizedKeysSync.scheduleCapsule(summary.capsuleOwnerUserId, summary.capsuleId)
    await this.relays.confirmRelayClosures(relayIds)
    return summary
  }

  public async listAll(adminUserId: string): Promise<SshGrantSummary[]> {
    return await this.db.transaction(async tx => {
      await this.lockAdmin(tx, adminUserId, 'list SSH capsule grants')
      return await this.summaries(tx)
    })
  }

  /**
   * Projects every currently eligible grant of one key. The document is a
   * convenience for the workstation and never authorizes a connection.
   */
  public async generateOpenSshConfig(userId: string, publicKeyId: string): Promise<SshOpenSshConfigOutput> {
    const { sshCapsuleGrants, sshPublicKeys, capsules, sshCapsuleAccess } = this.tables
    const [key] = await this.db
      .select({ id: sshPublicKeys.id })
      .from(sshPublicKeys)
      .where(
        and(
          eq(sshPublicKeys.id, publicKeyId),
          eq(sshPublicKeys.ownerUserId, userId),
          eq(sshPublicKeys.status, SshPublicKeyStatus.ACTIVE),
        ),
      )
      .limit(1)
    if (!key) {
      throw sshNotFound('An active SSH public key was not found.')
    }
    const grants = await this.db
      .select({
        grantId: sshCapsuleGrants.id,
        capsuleId: capsules.id,
        capsuleName: capsules.name,
      })
      .from(sshCapsuleGrants)
      .innerJoin(sshPublicKeys, eq(sshPublicKeys.id, sshCapsuleGrants.publicKeyId))
      .innerJoin(capsules, eq(capsules.id, sshCapsuleGrants.capsuleId))
      .innerJoin(sshCapsuleAccess, eq(sshCapsuleAccess.capsuleId, sshCapsuleGrants.capsuleId))
      .where(and(eq(sshCapsuleGrants.publicKeyId, key.id), eligibleGrant(this.tables)))
      .orderBy(asc(capsules.name), asc(capsules.id))
    return renderOpenSshConfig(this.config, grants)
  }

  /**
   * A shared lock keeps administrator state stable. An exclusive lock would
   * conflict with the foreign-key check of a grant revocation that already
   * holds its grant, inverting the lock order.
   */
  private async lockAdmin(tx: SshDatabaseTransaction, adminUserId: string, action: string): Promise<void> {
    const { users } = this.tables
    const [admin] = await tx
      .select({
        isAdmin: users.isAdmin,
      })
      .from(users)
      .where(eq(users.id, adminUserId))
      .for('share')
      .limit(1)
    if (!admin?.isAdmin) {
      throw sshForbidden(`Administrator access is required to ${action}.`)
    }
  }

  private async summaries(tx: SshDatabaseTransaction, scope?: SQL): Promise<SshGrantSummary[]> {
    const { sshCapsuleGrants, sshPublicKeys, capsules } = this.tables
    const records = await tx
      .select({
        grant: sshCapsuleGrants,
        key: sshPublicKeys,
        capsuleName: capsules.name,
      })
      .from(sshCapsuleGrants)
      .innerJoin(sshPublicKeys, eq(sshPublicKeys.id, sshCapsuleGrants.publicKeyId))
      .innerJoin(capsules, eq(capsules.id, sshCapsuleGrants.capsuleId))
      .where(scope)
      .orderBy(asc(sshCapsuleGrants.createdAt), asc(sshCapsuleGrants.id))
    return records.map(({ grant, key, capsuleName }) =>
      SshGrantSummarySchema.parse({
        id: grant.id,
        publicKeyId: grant.publicKeyId,
        keyOwnerUserId: grant.keyOwnerUserId,
        capsuleOwnerUserId: grant.capsuleOwnerUserId,
        capsuleId: grant.capsuleId,
        capsuleName,
        boundByAdminUserId: grant.boundByAdminUserId,
        revokedByUserId: grant.revokedByUserId,
        keyAlgorithm: key.algorithm,
        keyFingerprint: key.fingerprint,
        keyLabel: key.label,
        status: grant.status,
        createdAt: toIsoTimestamp(grant.createdAt, 'createdAt', grant.id),
        revokedAt: toNullableIsoTimestamp(grant.revokedAt, 'revokedAt', grant.id),
      }),
    )
  }
}
