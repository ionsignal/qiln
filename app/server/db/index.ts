import postgres from 'postgres'
import { relations } from '@server/db/relations'
import { QueryLogger } from '@server/db/log'
import { drizzle } from 'drizzle-orm/postgres-js'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'

export type Database = PostgresJsDatabase<typeof relations>

export interface DatabaseOptions {
  queries: boolean
}

/**
 * Creates the Web database connection.
 */
export function createDatabase(connectionString: string, options: DatabaseOptions) {
  if (!connectionString) {
    throw new Error('[Fatal] Database connection string is missing.')
  }
  const client = postgres(connectionString, {
    max: 20,
    transform: { undefined: null },
  })
  const db = drizzle({
    client,
    relations,
    logger: options.queries === true ? new QueryLogger() : false,
  })
  const close = async () => {
    await client.end()
  }
  return {
    db,
    close,
  }
}
