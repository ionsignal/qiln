import {
  CapsuleBlueprintCommandName,
  SYSTEM_TARGET_ID,
  TargetType,
  type CapsuleBlueprintManifest,
  type CapsuleChannel,
} from '@qiln/core/server'

/**
 * Public-engine capsule blueprint service.
 *
 * Blueprint listing is worker-authoritative because the worker owns the runtime
 * registry used for actual branch provisioning. The engine only brokers the
 * system-scoped control-plane request through the Capsule Channel.
 */
export class CapsuleBlueprintService {
  constructor(private readonly channel: CapsuleChannel) {}

  public list(): Promise<CapsuleBlueprintManifest> {
    return this.channel.command(CapsuleBlueprintCommandName.BLUEPRINTS_LIST, {
      target: {
        type: TargetType.SYSTEM,
        id: SYSTEM_TARGET_ID,
      },
    })
  }
}
