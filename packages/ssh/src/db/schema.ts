import type { PgColumn } from 'drizzle-orm/pg-core'
import { createAccessTable } from './access'
import { createGrantsTable } from './grants'
import { createKeysTable } from './keys'
import { createRelaysTable } from './relays'
import { createTicketsTable } from './tickets'

export interface SshSchemaBindings {
  users: {
    id: PgColumn
  }
  capsules: {
    id: PgColumn
  }
}

/**
 * Composes SSH persistence against the Host's existing identity columns.
 *
 * The returned handles must be installed in the final Host schema and supplied
 * unchanged to SSH services.
 */
export function createSshSchema(bindings: SshSchemaBindings) {
  const userId = bindings.users.id
  const capsuleId = bindings.capsules.id
  const sshPublicKeys = createKeysTable(userId)
  const sshCapsuleAccess = createAccessTable(capsuleId)
  const sshCapsuleGrants = createGrantsTable({
    userId,
    capsuleId,
    publicKeyId: sshPublicKeys.id,
  })
  const sshTickets = createTicketsTable({
    userId,
    capsuleId,
    publicKeyId: sshPublicKeys.id,
    grantId: sshCapsuleGrants.id,
  })
  const sshRelays = createRelaysTable({
    userId,
    capsuleId,
    publicKeyId: sshPublicKeys.id,
    ticketId: sshTickets.id,
  })
  return {
    sshPublicKeys,
    sshCapsuleAccess,
    sshCapsuleGrants,
    sshTickets,
    sshRelays,
  }
}

export type SshTables = ReturnType<typeof createSshSchema>
