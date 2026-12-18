import { CapsuleBlueprintCommandName } from '@qiln/core/server'
import { commandOptions } from '../errors'
import type { ChannelHandlerDependencies } from '../types'

/**
 * Registers worker-authoritative capsule blueprint discovery handlers.
 *
 * The worker owns the loaded blueprint registry because it is the process that
 * actually provisions branches from those definitions.
 */
export function registerCapsuleBlueprintHandlers({ channel, blueprints }: ChannelHandlerDependencies): void {
  channel.handle(CapsuleBlueprintCommandName.BLUEPRINTS_LIST, () => blueprints.manifest(), commandOptions)
}
