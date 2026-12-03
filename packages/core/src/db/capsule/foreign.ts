import { uuid, type PgColumn } from 'drizzle-orm/pg-core'

type OnDelete = 'cascade' | 'restrict' | 'set null'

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
