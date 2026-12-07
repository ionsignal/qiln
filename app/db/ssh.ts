import {
  createSshSchema,
  sshPublicKeyAlgorithmEnum,
  sshPublicKeyStatusEnum,
  sshAccessStateEnum,
  sshAccessBlockReasonEnum,
  sshGrantStatusEnum,
  sshTicketStatusEnum,
  sshRelayStatusEnum,
} from '@qiln/ssh/server'
import { users } from './users'
import { capsuleTables } from './capsule'

/**
 * SSH-only physical composition. Web runtime modules must not import this
 * module or the complete migration schema.
 */
export const sshTables = createSshSchema({
  users,
  capsules: capsuleTables.capsules,
})

export {
  sshPublicKeyAlgorithmEnum,
  sshPublicKeyStatusEnum,
  sshAccessStateEnum,
  sshAccessBlockReasonEnum,
  sshGrantStatusEnum,
  sshTicketStatusEnum,
  sshRelayStatusEnum,
}

export const { sshPublicKeys, sshCapsuleAccess, sshCapsuleGrants, sshTickets, sshRelays } = sshTables

export const sshSchema = {
  sshPublicKeyAlgorithmEnum,
  sshPublicKeyStatusEnum,
  sshAccessStateEnum,
  sshAccessBlockReasonEnum,
  sshGrantStatusEnum,
  sshTicketStatusEnum,
  sshRelayStatusEnum,
  ...sshTables,
} as const
