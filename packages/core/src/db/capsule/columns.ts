import { sql } from 'drizzle-orm'
import { timestamp, uuid, type PgColumn } from 'drizzle-orm/pg-core'

type OnDelete = 'cascade' | 'restrict' | 'set null'

/**
 * Every capsule timestamp has millisecond precision, matching JavaScript Date,
 * so persisted instants compare exactly with values read back.
 */
export const timestampMs = <TName extends string>(name: TName) =>
  timestamp(name, { withTimezone: true, mode: 'date', precision: 3 })

export const primaryId = () =>
  uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`)

export const timestamps = () => ({
  createdAt: timestampMs('created_at').notNull().defaultNow(),
  updatedAt: timestampMs('updated_at').notNull().defaultNow(),
})

/**
 * Foreign-key uuid columns shared by every capsule table.
 *
 * Each call states its `onDelete` action so it can be reviewed against the
 * physical schema. Omitting it leaves the database default (no action).
 */
export const foreign = {
  required<TName extends string>(name: TName, parent: PgColumn, onDelete?: OnDelete) {
    return uuid(name)
      .notNull()
      .references(() => parent, { onDelete })
  },
  optional<TName extends string>(name: TName, parent: PgColumn, onDelete?: OnDelete) {
    return uuid(name).references(() => parent, { onDelete })
  },
  primary<TName extends string>(name: TName, parent: PgColumn, onDelete?: OnDelete) {
    return uuid(name)
      .primaryKey()
      .references(() => parent, { onDelete })
  },
}
