import { and, eq, inArray, type SQL } from 'drizzle-orm'
import { SshGrantStatus, SshTicketStatus } from '@qiln/core/server'
import type { SshDatabaseTransaction, SshPersistenceTables } from '../db/persistence'

type Row<TName extends keyof SshPersistenceTables> = SshPersistenceTables[TName]['$inferSelect']

/**
 * Every SSH policy transaction locks in this order, skipping rows it does not
 * need: administrator → public key → capsule → destroy operation → access fence
 * → grant → ticket → relay. Several rows of one table are locked in ID order.
 */
export async function lockKey(
  tx: SshDatabaseTransaction,
  { sshPublicKeys }: SshPersistenceTables,
  publicKeyId: string,
): Promise<Row<'sshPublicKeys'> | undefined> {
  const [key] = await tx.select().from(sshPublicKeys).where(eq(sshPublicKeys.id, publicKeyId)).for('update').limit(1)
  return key
}

export async function lockCapsule(
  tx: SshDatabaseTransaction,
  { capsules }: SshPersistenceTables,
  capsuleId: string,
): Promise<Row<'capsules'> | undefined> {
  const [capsule] = await tx.select().from(capsules).where(eq(capsules.id, capsuleId)).for('update').limit(1)
  return capsule
}

export async function lockAccess(
  tx: SshDatabaseTransaction,
  { sshCapsuleAccess }: SshPersistenceTables,
  capsuleId: string,
): Promise<Row<'sshCapsuleAccess'> | undefined> {
  const [access] = await tx
    .select()
    .from(sshCapsuleAccess)
    .where(eq(sshCapsuleAccess.capsuleId, capsuleId))
    .for('update')
    .limit(1)
  return access
}

export async function lockGrant(
  tx: SshDatabaseTransaction,
  { sshCapsuleGrants }: SshPersistenceTables,
  grantId: string,
): Promise<Row<'sshCapsuleGrants'> | undefined> {
  const [grant] = await tx
    .select()
    .from(sshCapsuleGrants)
    .where(eq(sshCapsuleGrants.id, grantId))
    .for('update')
    .limit(1)
  return grant
}

export async function lockTicket(
  tx: SshDatabaseTransaction,
  { sshTickets }: SshPersistenceTables,
  ticketId: string,
): Promise<Row<'sshTickets'> | undefined> {
  const [ticket] = await tx.select().from(sshTickets).where(eq(sshTickets.id, ticketId)).for('update').limit(1)
  return ticket
}

export async function lockRelay(
  tx: SshDatabaseTransaction,
  { sshRelays }: SshPersistenceTables,
  relayId: string,
  gatewayInstanceId: string,
): Promise<Row<'sshRelays'> | undefined> {
  const [relay] = await tx
    .select()
    .from(sshRelays)
    .where(and(eq(sshRelays.id, relayId), eq(sshRelays.gatewayInstanceId, gatewayInstanceId)))
    .for('update')
    .limit(1)
  return relay
}

/**
 * Revokes the active grants in scope and returns them. Grants that are already
 * revoked keep their original timestamp and author.
 */
export async function revokeGrants(
  tx: SshDatabaseTransaction,
  { sshCapsuleGrants }: SshPersistenceTables,
  scope: SQL,
  revokedByUserId: string | null,
): Promise<Row<'sshCapsuleGrants'>[]> {
  const active = await tx
    .select({ id: sshCapsuleGrants.id })
    .from(sshCapsuleGrants)
    .where(and(scope, eq(sshCapsuleGrants.status, SshGrantStatus.ACTIVE)))
    .orderBy(sshCapsuleGrants.id)
    .for('update')
  if (active.length === 0) {
    return []
  }
  const grantIds = active.map(grant => grant.id)
  return await tx
    .update(sshCapsuleGrants)
    .set({ status: SshGrantStatus.REVOKED, revokedByUserId, revokedAt: new Date() })
    .where(inArray(sshCapsuleGrants.id, grantIds))
    .returning()
}

/**
 * Revokes the issued and redeemed tickets in scope and returns their count.
 */
export async function revokeTickets(
  tx: SshDatabaseTransaction,
  { sshTickets }: SshPersistenceTables,
  scope: SQL,
): Promise<number> {
  const revocable = await tx
    .select({ id: sshTickets.id })
    .from(sshTickets)
    .where(and(scope, inArray(sshTickets.status, [SshTicketStatus.ISSUED, SshTicketStatus.REDEEMED])))
    .orderBy(sshTickets.id)
    .for('update')
  if (revocable.length > 0) {
    const ticketIds = revocable.map(ticket => ticket.id)
    await tx
      .update(sshTickets)
      .set({ status: SshTicketStatus.REVOKED, revokedAt: new Date() })
      .where(inArray(sshTickets.id, ticketIds))
  }
  return revocable.length
}
