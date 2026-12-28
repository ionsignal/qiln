import { createHash, randomBytes } from 'node:crypto'
import { isIP } from 'node:net'
import { and, eq } from 'drizzle-orm'
import {
  SshAccessState,
  SshDestinationSchema,
  SshGatewayKeyEligibilityOutputSchema,
  SshGatewayInstanceIdSchema,
  SshGrantStatus,
  SshOpaqueTicketSchema,
  SshPublicKeyStatus,
  SshRelayActivationOutputSchema,
  SshRelayCloseOutputSchema,
  SshRelayOpeningSchema,
  SshRelayClosureReasonSchema,
  SshRelayStatus,
  SshTicketIssueOutputSchema,
  SshTicketStatus,
  type SshCanonicalPublicKey,
  type SshDestination,
  type SshGatewayAuthentication,
  type SshGatewayKeyEligibilityOutput,
  type SshRelayActivationOutput,
  type SshRelayCloseOutput,
  type SshRelayOpening,
  type SshTicketIssueOutput,
} from '@qiln/core/server'
import { sshConflict, sshForbidden, sshNotFound, toIsoTimestamp } from './errors'
import { eligibleGrant } from './grants'
import { lockAccess, lockCapsule, lockGrant, lockKey, lockRelay, lockTicket } from './locks'
import type { SshDatabaseTransaction, SshPersistence } from '../db/persistence'

type PublicKeyRow = SshPersistence['tables']['sshPublicKeys']['$inferSelect']
type GrantRow = SshPersistence['tables']['sshCapsuleGrants']['$inferSelect']
type TicketRow = SshPersistence['tables']['sshTickets']['$inferSelect']

interface LockedBinding {
  key: PublicKeyRow
  grant: GrantRow
  destination: SshDestination
}

function hashTicket(ticket: string): `sha256:${string}` {
  return `sha256:${createHash('sha256').update(ticket, 'utf8').digest('hex')}`
}

function assertOfferedKey(registered: PublicKeyRow, offered: SshCanonicalPublicKey): void {
  if (
    registered.algorithm !== offered.algorithm ||
    registered.publicKeyBlob !== offered.publicKeyBlob ||
    registered.fingerprint !== offered.fingerprint
  ) {
    throw sshForbidden('The offered SSH public key does not match the key registered for this grant.')
  }
}

function assertTicketBinding(ticket: TicketRow, grant: GrantRow): void {
  if (
    ticket.grantId !== grant.id ||
    ticket.publicKeyId !== grant.publicKeyId ||
    ticket.userId !== grant.keyOwnerUserId ||
    ticket.capsuleId !== grant.capsuleId
  ) {
    throw sshConflict('The SSH ticket does not match its durable key and capsule grant.')
  }
}

export class SshTicketService {
  private readonly db: SshPersistence['db']
  private readonly tables: SshPersistence['tables']

  constructor(
    persistence: SshPersistence,
    private readonly ticketTtlMs: number,
  ) {
    this.db = persistence.db
    this.tables = persistence.tables
    if (!Number.isSafeInteger(ticketTtlMs) || ticketTtlMs <= 0) {
      throw new RangeError('SSH ticket TTL must be a positive safe integer.')
    }
  }

  public async checkEligibility({ grantId, key }: SshGatewayAuthentication): Promise<SshGatewayKeyEligibilityOutput> {
    const { sshPublicKeys, sshCapsuleGrants, sshCapsuleAccess, capsules } = this.tables
    const eligible = await this.db
      .select({
        grantId: sshCapsuleGrants.id,
      })
      .from(sshCapsuleGrants)
      .innerJoin(sshPublicKeys, eq(sshPublicKeys.id, sshCapsuleGrants.publicKeyId))
      .innerJoin(sshCapsuleAccess, eq(sshCapsuleAccess.capsuleId, sshCapsuleGrants.capsuleId))
      .innerJoin(capsules, eq(capsules.id, sshCapsuleGrants.capsuleId))
      .where(
        and(
          eq(sshCapsuleGrants.id, grantId),
          eq(sshPublicKeys.algorithm, key.algorithm),
          eq(sshPublicKeys.publicKeyBlob, key.publicKeyBlob),
          eq(sshPublicKeys.fingerprint, key.fingerprint),
          eligibleGrant(this.tables),
        ),
      )
      .limit(1)

    return SshGatewayKeyEligibilityOutputSchema.parse({
      eligible: eligible.length === 1,
    })
  }

  public async issue({ grantId, key: offeredKey }: SshGatewayAuthentication): Promise<SshTicketIssueOutput> {
    const { sshTickets } = this.tables
    const ticket = SshOpaqueTicketSchema.parse(randomBytes(32).toString('base64url'))
    const expiresAt = await this.db.transaction(async tx => {
      const { key, grant } = await this.lockBinding(tx, grantId)
      assertOfferedKey(key, offeredKey)
      const issuedAt = new Date()
      const expiresAt = new Date(issuedAt.getTime() + this.ticketTtlMs)
      await tx.insert(sshTickets).values({
        ticketHash: hashTicket(ticket),
        publicKeyId: key.id,
        grantId: grant.id,
        userId: key.ownerUserId,
        capsuleId: grant.capsuleId,
        status: SshTicketStatus.ISSUED,
        expiresAt,
        issuedAt,
      })
      return expiresAt
    })
    return SshTicketIssueOutputSchema.parse({
      ticket,
      expiresAt: expiresAt.toISOString(),
    })
  }

  public async redeem(
    opaqueTicket: string,
    offeredKey: SshCanonicalPublicKey,
    gatewayInstanceId: string,
  ): Promise<SshRelayOpening> {
    const { sshTickets, sshRelays } = this.tables
    const ticketHash = hashTicket(SshOpaqueTicketSchema.parse(opaqueTicket))
    const parsedGatewayInstanceId = SshGatewayInstanceIdSchema.parse(gatewayInstanceId)
    return await this.db.transaction(async tx => {
      const [identity] = await tx
        .select({ id: sshTickets.id, grantId: sshTickets.grantId })
        .from(sshTickets)
        .where(eq(sshTickets.ticketHash, ticketHash))
        .limit(1)
      if (!identity) {
        throw sshNotFound('SSH gateway ticket not found.')
      }
      const { key, grant, destination } = await this.lockBinding(tx, identity.grantId)
      assertOfferedKey(key, offeredKey)
      const ticket = await lockTicket(tx, this.tables, identity.id)
      if (!ticket || ticket.status !== SshTicketStatus.ISSUED || ticket.expiresAt.getTime() <= Date.now()) {
        throw sshForbidden('SSH gateway ticket is expired, revoked, redeemed, or otherwise ineligible.')
      }
      assertTicketBinding(ticket, grant)
      const now = new Date()
      await tx
        .update(sshTickets)
        .set({
          status: SshTicketStatus.REDEEMED,
          redeemedAt: now,
        })
        .where(eq(sshTickets.id, ticket.id))
      const [relay] = await tx
        .insert(sshRelays)
        .values({
          ticketId: ticket.id,
          publicKeyId: ticket.publicKeyId,
          userId: ticket.userId,
          capsuleId: ticket.capsuleId,
          gatewayInstanceId: parsedGatewayInstanceId,
          status: SshRelayStatus.OPENING,
          openedAt: now,
        })
        .returning({
          id: sshRelays.id,
        })
      if (!relay) {
        throw sshConflict('Failed to create the opening SSH relay record.')
      }
      return SshRelayOpeningSchema.parse({
        relayId: relay.id,
        destination,
        openedAt: now.toISOString(),
      })
    })
  }

  public async activate(relayId: string, gatewayInstanceId: string): Promise<SshRelayActivationOutput> {
    const { sshRelays, sshTickets } = this.tables
    const parsedGatewayInstanceId = SshGatewayInstanceIdSchema.parse(gatewayInstanceId)
    return await this.db.transaction(async tx => {
      const [identity] = await tx
        .select({ ticketId: sshTickets.id, grantId: sshTickets.grantId })
        .from(sshRelays)
        .innerJoin(sshTickets, eq(sshTickets.id, sshRelays.ticketId))
        .where(eq(sshRelays.id, relayId))
        .limit(1)
      if (!identity) {
        throw sshNotFound('SSH relay not found.', {
          relayId,
        })
      }
      const { grant, destination } = await this.lockBinding(tx, identity.grantId)
      const ticket = await lockTicket(tx, this.tables, identity.ticketId)
      const relay = await lockRelay(tx, this.tables, relayId, parsedGatewayInstanceId)
      if (
        !ticket ||
        !relay ||
        ticket.status !== SshTicketStatus.REDEEMED ||
        relay.status !== SshRelayStatus.OPENING ||
        relay.ticketId !== ticket.id ||
        relay.publicKeyId !== ticket.publicKeyId ||
        relay.userId !== ticket.userId ||
        relay.capsuleId !== ticket.capsuleId
      ) {
        throw sshConflict('SSH relay is not eligible for activation.', {
          relayId,
        })
      }
      assertTicketBinding(ticket, grant)
      const activatedAt = new Date()
      await tx
        .update(sshRelays)
        .set({
          status: SshRelayStatus.ACTIVE,
          activatedAt,
        })
        .where(eq(sshRelays.id, relay.id))
      return SshRelayActivationOutputSchema.parse({
        relayId: relay.id,
        destination,
        activatedAt: activatedAt.toISOString(),
      })
    })
  }

  public async close(relayId: string, gatewayInstanceId: string, reason: string): Promise<SshRelayCloseOutput> {
    const { sshRelays } = this.tables
    const parsedGatewayInstanceId = SshGatewayInstanceIdSchema.parse(gatewayInstanceId)
    const parsedReason = SshRelayClosureReasonSchema.parse(reason)
    return await this.db.transaction(async tx => {
      const relay = await lockRelay(tx, this.tables, relayId, parsedGatewayInstanceId)
      if (!relay) {
        throw sshNotFound('SSH relay not found.', {
          relayId,
        })
      }
      let closedAt = relay.closedAt
      if (closedAt === null) {
        closedAt = new Date()
        await tx
          .update(sshRelays)
          .set({
            status: SshRelayStatus.CLOSED,
            closingAt: relay.closingAt ?? closedAt,
            closedAt,
            closureReason: relay.closureReason ?? parsedReason,
          })
          .where(eq(sshRelays.id, relay.id))
      }
      return SshRelayCloseOutputSchema.parse({
        relayId: relay.id,
        closedAt: toIsoTimestamp(closedAt, 'closedAt', relay.id),
      })
    })
  }

  /**
   * Locks one grant with its key, capsule, and access fence, then proves that
   * together they currently permit access. Grant identity columns never change,
   * so reading them unlocked only selects which rows to lock.
   */
  private async lockBinding(tx: SshDatabaseTransaction, grantId: string): Promise<LockedBinding> {
    const { sshCapsuleGrants } = this.tables
    const [identity] = await tx
      .select({ publicKeyId: sshCapsuleGrants.publicKeyId, capsuleId: sshCapsuleGrants.capsuleId })
      .from(sshCapsuleGrants)
      .where(eq(sshCapsuleGrants.id, grantId))
      .limit(1)
    if (!identity) {
      throw sshForbidden('SSH capsule grant is not eligible.', { grantId })
    }
    const key = await lockKey(tx, this.tables, identity.publicKeyId)
    const capsule = await lockCapsule(tx, this.tables, identity.capsuleId)
    const access = await lockAccess(tx, this.tables, identity.capsuleId)
    const grant = await lockGrant(tx, this.tables, grantId)
    if (
      !key ||
      !capsule ||
      !access ||
      !grant ||
      key.status !== SshPublicKeyStatus.ACTIVE ||
      grant.status !== SshGrantStatus.ACTIVE ||
      grant.publicKeyId !== key.id ||
      grant.keyOwnerUserId !== key.ownerUserId ||
      grant.capsuleId !== capsule.id ||
      grant.capsuleOwnerUserId !== capsule.ownerId ||
      capsule.lifecycleStatus !== 'active' ||
      capsule.runtimeStatus !== 'online' ||
      access.state !== SshAccessState.ENABLED
    ) {
      throw sshForbidden('SSH access is not currently eligible for this capsule.', {
        grantId,
        capsuleId: identity.capsuleId,
        lifecycleStatus: capsule?.lifecycleStatus ?? null,
        runtimeStatus: capsule?.runtimeStatus ?? null,
        accessState: access?.state ?? null,
      })
    }
    if (capsule.runtimeIp === null || isIP(capsule.runtimeIp) === 0) {
      throw sshConflict('The online capsule has no valid Host-authorized private SSH destination.', {
        capsuleId: capsule.id,
      })
    }
    const destination = SshDestinationSchema.parse({
      host: capsule.runtimeIp,
      port: 22,
    })
    return { key, grant, destination }
  }
}
