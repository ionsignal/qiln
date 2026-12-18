import type { CapsuleBlueprintRegistry, CapsuleNatsChannel } from '@qiln/core/server'
import type { CapsuleService } from '../services/capsule'
import type { SshAuthorizedKeysSyncService } from '../services/ssh'

/**
 * The only runtime members command handlers consume. Handlers depend on this
 * narrow shape rather than on the Worker runtime that composes them.
 */
export interface ChannelHandlerDependencies {
  channel: CapsuleNatsChannel
  capsule: CapsuleService
  blueprints: CapsuleBlueprintRegistry
  sshAuthorizedKeys: SshAuthorizedKeysSyncService
}
