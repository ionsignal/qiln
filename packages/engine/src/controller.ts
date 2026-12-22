import { CapsuleEventHub } from './events/capsule'
import { BlueprintService } from './services/blueprint'
import { CapsuleService } from './services/capsule'
import { OperationService } from './services/operation'
import { SnapshotService } from './services/snapshot'
import type { CapsuleChannel } from '@qiln/core/server'

/**
 * Engine services over the application's Capsule Channel. Engine owns only its
 * event fanout, never the channel connection.
 */
export class QilnEngineController {
  public readonly events: CapsuleEventHub
  public readonly blueprint: BlueprintService
  public readonly capsule: CapsuleService
  public readonly operation: OperationService
  public readonly snapshot: SnapshotService

  constructor(channel: CapsuleChannel) {
    this.events = new CapsuleEventHub(channel)
    this.blueprint = new BlueprintService(channel)
    this.capsule = new CapsuleService(channel)
    this.operation = new OperationService(channel)
    this.snapshot = new SnapshotService(channel)
  }
}
