import postgres from 'postgres'
import { loadEnvironmentConfig } from '@server/env'

const SSH_ROLE = 'qiln-ssh'

/**
 * Least-privilege table access for the SSH authority role, derived from the
 * queries in @qiln/ssh. The role never deletes rows.
 *
 * Row locks (SELECT ... FOR UPDATE) require UPDATE on at least one column, so
 * tables SSH only locks expose their least sensitive column. Capsule and
 * operation rows are read whole by SSH policy, hence table-level SELECT.
 */
const SSH_TABLE_PRIVILEGES = {
  users: 'SELECT (id, is_admin), UPDATE (avatar)',
  capsules: 'SELECT, UPDATE (updated_at)',
  capsule_operations: 'SELECT, UPDATE (updated_at)',
  ssh_public_keys: 'SELECT, INSERT, UPDATE (status, revoked_at)',
  ssh_capsule_access: 'SELECT, INSERT, UPDATE (state, block_reason, enabled_at, blocked_at, updated_at)',
  ssh_capsule_grants: 'SELECT, INSERT, UPDATE (status, revoked_by_user_id, revoked_at)',
  ssh_tickets: 'SELECT, INSERT, UPDATE (status, redeemed_at, revoked_at)',
  ssh_relays: 'SELECT, INSERT, UPDATE (status, activated_at, closing_at, closed_at, closure_reason)',
}

/**
 * Applies the SSH role grants after migration. Run as the table owner. The
 * statements use constants only, and the revoke makes the result converge when
 * a privilege is removed from the list above.
 */
async function grant() {
  console.log('[Grant] Loading configuration...')
  const config = await loadEnvironmentConfig()
  const sql = postgres(config.database.url, {
    max: 1,
    onnotice: () => {},
  })
  try {
    console.log(`[Grant] Applying privileges for '${SSH_ROLE}'...`)
    await sql.unsafe(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM "${SSH_ROLE}"`)
    // The image bootstrap revokes CONNECT from PUBLIC.
    await sql.unsafe(
      `DO $$ BEGIN EXECUTE format('GRANT CONNECT ON DATABASE %I TO "${SSH_ROLE}"', current_database()); END $$`,
    )
    for (const [table, privileges] of Object.entries(SSH_TABLE_PRIVILEGES)) {
      await sql.unsafe(`GRANT ${privileges} ON ${table} TO "${SSH_ROLE}"`)
    }
    console.log('[Grant] SSH role privileges applied.')
  } catch (err) {
    console.error('[Grant] Failed to apply SSH role privileges:', err)
    process.exit(1)
  } finally {
    await sql.end()
  }
}

grant()
