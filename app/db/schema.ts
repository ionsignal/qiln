import { webSchema } from './web'
import { sshSchema } from './ssh'

export { users } from './users'
export { sessions } from './session'

export * from './capsule'
export * from './ssh'

/**
 * Complete physical schema for Drizzle tooling only.
 *
 * Web and SSH are composed together here so one migration history covers both
 * authorities. Runtime modules import their own composition instead.
 */
export const schema = { ...webSchema, ...sshSchema } as const
