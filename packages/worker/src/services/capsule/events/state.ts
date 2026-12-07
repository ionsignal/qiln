import { CapsuleStateEventName, TargetType, type CapsuleChannel, type CapsuleState } from '@qiln/core/server'

/**
 * Publishes best-effort invalidation hints for committed capsule state changes,
 * covering lifecycle and runtime.
 *
 * Callers must supply state returned by a committed repository transaction or
 * a fresh durable read after commit. Consumers must refetch PostgreSQL-
 * authoritative state after receiving an event. Delivery and ordering are not
 * guaranteed.
 */
export class CapsuleStateEventPublisher {
  constructor(private readonly channel: CapsuleChannel) {}

  public publishChanged(ownerId: string, state: CapsuleState): void {
    void this.channel
      .publish(CapsuleStateEventName.STATE_CHANGED, {
        type: CapsuleStateEventName.STATE_CHANGED,
        target: {
          type: TargetType.OWNER,
          id: ownerId,
        },
        ...state,
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : 'Unknown capsule state event publishing error'
        console.warn(
          `[CapsuleStateEventPublisher] Failed to publish committed state for capsule '${state.capsuleId}':`,
          message,
        )
      })
  }
}
