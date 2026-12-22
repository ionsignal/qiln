import { CapsuleReadCommandName } from '@qiln/core/server'
import { commandOptions } from '../../errors'
import type { ChannelHandlerDependencies } from '../../types'

/**
 * Owner targets are supplied by the trusted authenticated publisher.
 * Projections remain Worker-owned and never perform live provider reads.
 */
export function registerCapsuleReadHandlers({ channel, capsule }: ChannelHandlerDependencies): void {
  channel.handle(
    CapsuleReadCommandName.CAPSULE_LIST,
    async input => await capsule.read.list(input.target.id),
    commandOptions,
  )
  channel.handle(
    CapsuleReadCommandName.CAPSULE_DETAIL,
    async input => await capsule.read.detail(input.target.id, input.capsuleId),
    commandOptions,
  )
  channel.handle(
    CapsuleReadCommandName.CAPSULE_OPERATIONS_LIST,
    async ({ target, ...page }) => await capsule.history.list(target.id, page),
    commandOptions,
  )
  channel.handle(
    CapsuleReadCommandName.CAPSULE_OPERATION_DETAIL,
    async input => await capsule.history.detail(input.target.id, input.operationId),
    commandOptions,
  )
}
