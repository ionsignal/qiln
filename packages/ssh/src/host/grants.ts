import { and, asc, eq, inArray } from 'drizzle-orm'
import {
  SshAccessState,
  SshGrantStatus,
  SshGrantSummarySchema,
  SshOpenSshConfigOutputSchema,
  SshPublicKeyStatus,
  SshTicketStatus,
  type SshGrantSummary,
  type SshOpenSshConfigOutput,
} from '@qiln/core/server'
import { sshConflict, sshForbidden, sshNotFound, toIsoTimestamp, toNullableIsoTimestamp } from './errors'
import type { SshDatabaseTransaction, SshPersistence } from '../db/persistence'
import type { SshRelayCoordinator } from './relays'
import type { SshAuthorizedKeysSyncDispatcher } from './sync'
import type { SshPolicyConfig } from './types'

const GRANT_REVOCATION_RELAY_REASON = 'capsule_grant_revoked'
const SSH_CONFIG_TOKEN_PATTERN = /^[^\s\u0000-\u001f\u007f]+$/

type GrantRow = SshPersistence['tables']['sshCapsuleGrants']['$inferSelect']
type PublicKeyRow = SshPersistence['tables']['sshPublicKeys']['$inferSelect']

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
    const { sshPublicKeys, capsules, sshCapsuleAccess, sshCapsuleGrants } = this.tables
    const summary = await this.db.transaction(async tx => {
      const admin = await this.lockAdmin(tx, adminUserId, 'bind an SSH key')
      const [key] = await tx
        .select()
        .from(sshPublicKeys)
        .where(eq(sshPublicKeys.id, publicKeyId))
        .for('update')
        .limit(1)
      if (!key || key.status !== SshPublicKeyStatus.ACTIVE) {
        throw sshNotFound('An active SSH public key was not found.')
      }
      const [capsule] = await tx
        .select({
          id: capsules.id,
          ownerId: capsules.ownerId,
          name: capsules.name,
          lifecycleStatus: capsules.lifecycleStatus,
          runtimeStatus: capsules.runtimeStatus,
        })
        .from(capsules)
        .where(eq(capsules.id, capsuleId))
        .for('update')
        .limit(1)
      if (!capsule) {
        throw sshNotFound('Capsule not found.')
      }
      const [access] = await tx
        .select()
        .from(sshCapsuleAccess)
        .where(eq(sshCapsuleAccess.capsuleId, capsule.id))
        .for('update')
        .limit(1)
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
      const [existingActiveGrant] = await tx
        .select({
          id: sshCapsuleGrants.id,
          capsuleId: sshCapsuleGrants.capsuleId,
        })
        .from(sshCapsuleGrants)
        .where(and(eq(sshCapsuleGrants.publicKeyId, key.id), eq(sshCapsuleGrants.status, SshGrantStatus.ACTIVE)))
        .for('update')
        .limit(1)
      if (existingActiveGrant) {
        throw sshConflict('This SSH key already has an active capsule grant.', {
          grantId: existingActiveGrant.id,
          capsuleId: existingActiveGrant.capsuleId,
        })
      }
      const [grant] = await tx
        .insert(sshCapsuleGrants)
        .values({
          publicKeyId: key.id,
          keyOwnerUserId: key.ownerUserId,
          capsuleOwnerUserId: capsule.ownerId,
          capsuleId: capsule.id,
          boundByAdminUserId: admin.id,
          revokedByUserId: null,
          status: SshGrantStatus.ACTIVE,
        })
        .returning()
      if (!grant) {
        throw sshConflict('Failed to create the SSH capsule grant.')
      }
      return this.summary(grant, key, capsule.name)
    })
    this.authorizedKeysSync.scheduleCapsule(summary.capsuleOwnerUserId, summary.capsuleId)
    return summary
  }

  public async revoke(adminUserId: string, grantId: string): Promise<SshGrantSummary> {
    const { sshCapsuleGrants, sshPublicKeys, capsules, sshTickets } = this.tables
    const revocation = await this.db.transaction(async tx => {
      const admin = await this.lockAdmin(tx, adminUserId, 'revoke an SSH capsule grant')
      const [grant] = await tx
        .select()
        .from(sshCapsuleGrants)
        .where(eq(sshCapsuleGrants.id, grantId))
        .for('update')
        .limit(1)
      if (!grant) {
        throw sshNotFound('SSH capsule grant not found.')
      }
      const [key] = await tx
        .select()
        .from(sshPublicKeys)
        .where(eq(sshPublicKeys.id, grant.publicKeyId))
        .for('update')
        .limit(1)
      // The capsule row is read unlocked: only its name is projected, and
      // locking it after the grant would invert the capsule-first lock order.
      const [capsule] = await tx
        .select({
          name: capsules.name,
        })
        .from(capsules)
        .where(eq(capsules.id, grant.capsuleId))
        .limit(1)
      if (!key || !capsule) {
        throw sshConflict('The SSH capsule grant has incomplete durable identity.')
      }
      if (grant.status === SshGrantStatus.REVOKED) {
        return {
          grant,
          key,
          capsuleName: capsule.name,
          relayIds: [],
        }
      }
      const now = new Date()
      const [revokedGrant] = await tx
        .update(sshCapsuleGrants)
        .set({
          status: SshGrantStatus.REVOKED,
          revokedByUserId: admin.id,
          revokedAt: now,
        })
        .where(and(eq(sshCapsuleGrants.id, grant.id), eq(sshCapsuleGrants.status, SshGrantStatus.ACTIVE)))
        .returning()
      if (!revokedGrant) {
        throw sshConflict('SSH capsule-grant revocation conflicted with another state transition.')
      }
      await tx
        .update(sshTickets)
        .set({
          status: SshTicketStatus.REVOKED,
          revokedAt: now,
        })
        .where(
          and(
            eq(sshTickets.grantId, grant.id),
            inArray(sshTickets.status, [SshTicketStatus.ISSUED, SshTicketStatus.REDEEMED]),
          ),
        )
      const relayIds = await this.relays.markGrantRelaysClosing(tx, revokedGrant, GRANT_REVOCATION_RELAY_REASON)
      return {
        grant: revokedGrant,
        key,
        capsuleName: capsule.name,
        relayIds,
      }
    })
    this.authorizedKeysSync.scheduleCapsule(revocation.grant.capsuleOwnerUserId, revocation.grant.capsuleId)
    await this.relays.confirmRelayClosures(revocation.relayIds)
    return this.summary(revocation.grant, revocation.key, revocation.capsuleName)
  }

  public async listAll(adminUserId: string): Promise<SshGrantSummary[]> {
    const { users, sshCapsuleGrants, sshPublicKeys, capsules } = this.tables
    const [admin] = await this.db
      .select({
        isAdmin: users.isAdmin,
      })
      .from(users)
      .where(eq(users.id, adminUserId))
      .limit(1)
    if (!admin?.isAdmin) {
      throw sshForbidden('Administrator access is required to list SSH capsule grants.')
    }
    const grants = await this.db
      .select({
        grant: sshCapsuleGrants,
        key: sshPublicKeys,
        capsuleName: capsules.name,
      })
      .from(sshCapsuleGrants)
      .innerJoin(sshPublicKeys, eq(sshPublicKeys.id, sshCapsuleGrants.publicKeyId))
      .innerJoin(capsules, eq(capsules.id, sshCapsuleGrants.capsuleId))
      .orderBy(asc(sshCapsuleGrants.createdAt), asc(sshCapsuleGrants.id))
    return grants.map(record => this.summary(record.grant, record.key, record.capsuleName))
  }

  public async generateOpenSshConfig(userId: string, publicKeyId: string): Promise<SshOpenSshConfigOutput> {
    const { sshCapsuleGrants, sshPublicKeys, capsules, sshCapsuleAccess } = this.tables
    const [record] = await this.db
      .select({
        capsuleId: capsules.id,
        capsuleName: capsules.name,
        keyStatus: sshPublicKeys.status,
        accessState: sshCapsuleAccess.state,
        runtimeStatus: capsules.runtimeStatus,
        lifecycleStatus: capsules.lifecycleStatus,
      })
      .from(sshCapsuleGrants)
      .innerJoin(sshPublicKeys, eq(sshPublicKeys.id, sshCapsuleGrants.publicKeyId))
      .innerJoin(capsules, eq(capsules.id, sshCapsuleGrants.capsuleId))
      .innerJoin(sshCapsuleAccess, eq(sshCapsuleAccess.capsuleId, sshCapsuleGrants.capsuleId))
      .where(
        and(
          eq(sshCapsuleGrants.publicKeyId, publicKeyId),
          eq(sshCapsuleGrants.keyOwnerUserId, userId),
          eq(sshCapsuleGrants.status, SshGrantStatus.ACTIVE),
        ),
      )
      .limit(1)
    if (!record) {
      throw sshNotFound('An active SSH capsule grant was not found for this public key.')
    }
    if (
      record.keyStatus !== SshPublicKeyStatus.ACTIVE ||
      record.accessState !== SshAccessState.ENABLED ||
      record.runtimeStatus !== 'online' ||
      record.lifecycleStatus !== 'active'
    ) {
      throw sshConflict('The SSH capsule grant is not currently eligible for an OpenSSH configuration.')
    }
    const gatewayHostAlias = this.assertConfigToken(this.config.gatewayHostAlias, 'gateway host alias')
    const publicHost = this.assertConfigToken(this.config.publicHost, 'public SSH host')
    const defaultIdentityFile = this.assertConfigToken(this.config.defaultIdentityFile, 'default identity file')
    const capsuleHostAlias = this.capsuleAlias(record.capsuleName, record.capsuleId)
    const config = [
      `Host ${gatewayHostAlias}`,
      `  HostName ${publicHost}`,
      `  Port ${this.config.publicPort}`,
      '  User qiln-gateway',
      `  IdentityFile ${defaultIdentityFile}`,
      '  IdentitiesOnly yes',
      '  RequestTTY no',
      '  ControlMaster no',
      '  LogLevel ERROR',
      '',
      `Host ${capsuleHostAlias}`,
      `  HostName ${capsuleHostAlias}`,
      `  HostKeyAlias ${capsuleHostAlias}`,
      '  User qiln',
      `  IdentityFile ${defaultIdentityFile}`,
      '  IdentitiesOnly yes',
      '  ForwardAgent no',
      `  ProxyCommand ssh -T -o RequestTTY=no -o LogLevel=ERROR ${gatewayHostAlias}`,
      '',
    ].join('\n')
    return SshOpenSshConfigOutputSchema.parse({
      gatewayHostAlias,
      capsuleHostAlias,
      capsuleName: record.capsuleName,
      config,
    })
  }

  private async lockAdmin(tx: SshDatabaseTransaction, adminUserId: string, action: string) {
    const { users } = this.tables
    const [admin] = await tx
      .select({
        id: users.id,
        isAdmin: users.isAdmin,
      })
      .from(users)
      .where(eq(users.id, adminUserId))
      .for('update')
      .limit(1)
    if (!admin?.isAdmin) {
      throw sshForbidden(`Administrator access is required to ${action}.`)
    }
    return admin
  }

  private summary(grant: GrantRow, key: PublicKeyRow, capsuleName: string): SshGrantSummary {
    return SshGrantSummarySchema.parse({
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
    })
  }

  private capsuleAlias(capsuleName: string, capsuleId: string): string {
    const normalizedName = capsuleName
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '')
    const safeName = normalizedName || 'capsule'
    return this.assertConfigToken(
      `${this.config.capsuleHostAliasPrefix}-${safeName}-${capsuleId.slice(0, 8)}`,
      'capsule host alias',
    )
  }

  private assertConfigToken(value: string, field: string): string {
    if (!SSH_CONFIG_TOKEN_PATTERN.test(value)) {
      throw sshConflict(`Configured SSH ${field} cannot be rendered safely in an OpenSSH configuration.`)
    }
    return value
  }
}
