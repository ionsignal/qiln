import { and, asc, eq, inArray } from 'drizzle-orm'
import {
  SshGrantStatus,
  SshPublicKeyStatus,
  SshPublicKeySummarySchema,
  SshTicketStatus,
  type SshPublicKeyRegistration,
  type SshPublicKeySummary,
} from '@qiln/core/server'
import { parseOpenSshPublicKey, SshPublicKeyError } from '../key'
import { sshBadRequest, sshConflict, sshNotFound, toIsoTimestamp, toNullableIsoTimestamp } from './errors'
import type { SshPersistence } from '../db/persistence'
import type { SshRelayCoordinator } from './relays'
import type { SshAuthorizedKeysSyncDispatcher } from './sync'

const KEY_REVOCATION_RELAY_REASON = 'public_key_revoked'

type PublicKeyRow = SshPersistence['tables']['sshPublicKeys']['$inferSelect']

interface SshPublicKeyRevocation {
  key: PublicKeyRow
  relayIds: string[]
  capsuleTarget: { ownerUserId: string; capsuleId: string } | null
}

export class SshPublicKeyService {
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

  public async register(ownerUserId: string, input: SshPublicKeyRegistration): Promise<SshPublicKeySummary> {
    const { sshPublicKeys } = this.tables
    let canonicalKey
    try {
      canonicalKey = parseOpenSshPublicKey(input.publicKey)
    } catch (error: unknown) {
      if (error instanceof SshPublicKeyError) {
        throw sshBadRequest(error.message, {
          keyErrorCode: error.code,
        })
      }
      throw error
    }
    try {
      const [created] = await this.db
        .insert(sshPublicKeys)
        .values({
          ownerUserId,
          algorithm: canonicalKey.algorithm,
          publicKeyBlob: canonicalKey.publicKeyBlob,
          fingerprint: canonicalKey.fingerprint,
          label: input.label ?? null,
          status: SshPublicKeyStatus.ACTIVE,
        })
        .returning()
      if (!created) {
        throw sshConflict('Failed to register the SSH public key.')
      }
      return this.summary(created)
    } catch (error: unknown) {
      const existing = await this.db
        .select()
        .from(sshPublicKeys)
        .where(eq(sshPublicKeys.publicKeyBlob, canonicalKey.publicKeyBlob))
        .limit(1)

      const key = existing[0]
      if (key) {
        throw sshConflict('This SSH public key is already registered.', {
          registeredOwnerUserId: key.ownerUserId,
          publicKeyId: key.id,
        })
      }
      throw error
    }
  }

  public async list(ownerUserId: string): Promise<SshPublicKeySummary[]> {
    const { sshPublicKeys } = this.tables
    const keys = await this.db
      .select()
      .from(sshPublicKeys)
      .where(eq(sshPublicKeys.ownerUserId, ownerUserId))
      .orderBy(asc(sshPublicKeys.createdAt), asc(sshPublicKeys.id))
    return keys.map(key => this.summary(key))
  }

  public async revoke(ownerUserId: string, publicKeyId: string): Promise<SshPublicKeySummary> {
    const { sshPublicKeys, sshCapsuleGrants, sshTickets } = this.tables
    const revocation: SshPublicKeyRevocation = await this.db.transaction(async tx => {
      const [key] = await tx
        .select()
        .from(sshPublicKeys)
        .where(and(eq(sshPublicKeys.id, publicKeyId), eq(sshPublicKeys.ownerUserId, ownerUserId)))
        .for('update')
        .limit(1)
      if (!key) {
        throw sshNotFound('SSH public key not found.')
      }
      if (key.status === SshPublicKeyStatus.REVOKED) {
        return {
          key,
          relayIds: [],
          capsuleTarget: null,
        }
      }
      // A key has at most one active grant, enforced by a partial unique index.
      const [activeGrant] = await tx
        .select({
          ownerUserId: sshCapsuleGrants.capsuleOwnerUserId,
          capsuleId: sshCapsuleGrants.capsuleId,
        })
        .from(sshCapsuleGrants)
        .where(and(eq(sshCapsuleGrants.publicKeyId, key.id), eq(sshCapsuleGrants.status, SshGrantStatus.ACTIVE)))
        .for('update')
        .limit(1)
      const now = new Date()
      const [revokedKey] = await tx
        .update(sshPublicKeys)
        .set({
          status: SshPublicKeyStatus.REVOKED,
          revokedAt: now,
        })
        .where(and(eq(sshPublicKeys.id, key.id), eq(sshPublicKeys.status, SshPublicKeyStatus.ACTIVE)))
        .returning()

      if (!revokedKey) {
        throw sshConflict('SSH public-key revocation conflicted with another state transition.')
      }
      await tx
        .update(sshCapsuleGrants)
        .set({
          status: SshGrantStatus.REVOKED,
          revokedByUserId: ownerUserId,
          revokedAt: now,
        })
        .where(and(eq(sshCapsuleGrants.publicKeyId, key.id), eq(sshCapsuleGrants.status, SshGrantStatus.ACTIVE)))
      await tx
        .update(sshTickets)
        .set({
          status: SshTicketStatus.REVOKED,
          revokedAt: now,
        })
        .where(
          and(
            eq(sshTickets.publicKeyId, key.id),
            inArray(sshTickets.status, [SshTicketStatus.ISSUED, SshTicketStatus.REDEEMED]),
          ),
        )
      const relayIds = await this.relays.markPublicKeyRelaysClosing(tx, key.id, KEY_REVOCATION_RELAY_REASON)
      return {
        key: revokedKey,
        relayIds,
        capsuleTarget: activeGrant ?? null,
      }
    })
    if (revocation.capsuleTarget !== null) {
      this.authorizedKeysSync.scheduleCapsule(revocation.capsuleTarget.ownerUserId, revocation.capsuleTarget.capsuleId)
    }
    await this.relays.confirmRelayClosures(revocation.relayIds)
    return this.summary(revocation.key)
  }

  private summary(key: PublicKeyRow): SshPublicKeySummary {
    return SshPublicKeySummarySchema.parse({
      id: key.id,
      ownerUserId: key.ownerUserId,
      algorithm: key.algorithm,
      fingerprint: key.fingerprint,
      label: key.label,
      status: key.status,
      createdAt: toIsoTimestamp(key.createdAt, 'createdAt', key.id),
      revokedAt: toNullableIsoTimestamp(key.revokedAt, 'revokedAt', key.id),
    })
  }
}
