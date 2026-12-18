import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { capsuleTables } from '../app/db/capsule'
import type { CapsulePersistence } from '@qiln/core/server'

/**
 * Worker repositories use explicit selections against the application's
 * physical handles. The mutation-authority session does not use this pool.
 */
export function createDatabase(connectionString: string) {
  const client = postgres(connectionString, {
    max: 20,
    transform: { undefined: null },
  })
  const db = drizzle({ client, logger: false })
  const persistence = {
    db,
    tables: capsuleTables,
  } satisfies CapsulePersistence<typeof db, typeof capsuleTables>
  return {
    persistence,
    async close(): Promise<void> {
      await client.end({ timeout: 5 })
    },
  }
}
