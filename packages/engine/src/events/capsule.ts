import {
  CapsuleChannelError,
  CapsuleChannelErrorCode,
  CapsuleOperationEventName,
  TargetType,
  type CapsuleChannel,
  type CapsuleEvent,
  type CapsuleStreamMessage,
} from '@qiln/core/server'

const LOGGER_PREFIX = '[QilnEngine CapsuleEvents]'
const MAX_QUEUE_SIZE = 500
const RESYNC: CapsuleStreamMessage = { type: 'resync' }
const INTERRUPTED: CapsuleStreamMessage = { type: 'interrupted' }

interface Subscriber {
  ownerId: string
  queue: CapsuleStreamMessage[]
  open: boolean
  failure: Error | null
  wake: (() => void) | null
}

/**
 * Step transitions name their operation so a timeline can refresh only that
 * operation. Every other event invalidates the capsule.
 */
function toMessage(event: CapsuleEvent): CapsuleStreamMessage {
  return event.type === CapsuleOperationEventName.OPERATION_STEP_CHANGED
    ? { type: 'invalidate_step', capsuleId: event.capsuleId, operationId: event.operationId }
    : { type: 'invalidate', capsuleId: event.capsuleId }
}

/**
 * Owner-scoped fanout of validated Capsule Channel events as invalidation hints.
 *
 * One channel subscription serves every client and starts with the first
 * client. Each client first receives `resync`, then invalidations for its
 * owner. Because Core NATS delivery is at most once, channel disconnection and
 * reconnection reach every client as `interrupted` and `resync`, and a full
 * queue collapses into one `resync`.
 *
 * If the channel subscription ends unexpectedly, every client stream fails
 * explicitly. The next client subscription restarts it.
 */
export class CapsuleEventHub {
  private readonly subscribers = new Set<Subscriber>()
  private controller: AbortController | null = null
  private loop: Promise<void> = Promise.resolve()
  private stopped = false

  constructor(private readonly channel: CapsuleChannel) {}

  public async *subscribe(ownerId: string, signal: AbortSignal): AsyncGenerator<CapsuleStreamMessage> {
    this.start()
    if (this.stopped || signal.aborted) {
      return
    }
    const subscriber: Subscriber = { ownerId, queue: [RESYNC], open: true, failure: null, wake: null }
    const close = () => this.close(subscriber)
    this.subscribers.add(subscriber)
    signal.addEventListener('abort', close)
    try {
      while (true) {
        const message = subscriber.queue.shift()
        if (message) {
          yield message
        } else if (subscriber.failure) {
          throw subscriber.failure
        } else if (!subscriber.open) {
          return
        } else {
          await new Promise<void>(resolve => {
            subscriber.wake = resolve
          })
        }
      }
    } finally {
      signal.removeEventListener('abort', close)
      this.subscribers.delete(subscriber)
    }
  }

  public async stop(): Promise<void> {
    this.stopped = true
    this.controller?.abort()
    for (const subscriber of this.subscribers) {
      this.close(subscriber)
    }
    await this.loop
  }

  private start(): void {
    if (this.stopped || this.controller) {
      return
    }
    this.controller = new AbortController()
    this.loop = this.run(this.controller.signal)
  }

  private async run(signal: AbortSignal): Promise<void> {
    const detach = this.channel.onConnection(change => this.push(change === 'reconnected' ? RESYNC : INTERRUPTED))
    let cause: unknown
    try {
      for await (const { target, event } of this.channel.subscribe(undefined, signal)) {
        if (target.type === TargetType.OWNER) {
          this.push(toMessage(event), target.id)
        }
      }
    } catch (error: unknown) {
      cause = error
    }
    detach()
    this.controller = null
    if (signal.aborted) {
      return
    }
    console.error(`${LOGGER_PREFIX} Event subscription ended unexpectedly.`, cause)
    const failure = new CapsuleChannelError('The capsule event stream terminated.', {
      code: CapsuleChannelErrorCode.TRANSPORT_ERROR,
    })
    for (const subscriber of this.subscribers) {
      this.close(subscriber, failure)
    }
  }

  private push(message: CapsuleStreamMessage, ownerId?: string): void {
    for (const subscriber of this.subscribers) {
      if (!subscriber.open || (ownerId !== undefined && subscriber.ownerId !== ownerId)) {
        continue
      }
      if (subscriber.queue.length < MAX_QUEUE_SIZE) {
        subscriber.queue.push(message)
      } else {
        subscriber.queue = [RESYNC]
      }
      this.wake(subscriber)
    }
  }

  private close(subscriber: Subscriber, failure: Error | null = null): void {
    subscriber.open = false
    subscriber.failure = failure
    subscriber.queue = []
    this.wake(subscriber)
  }

  private wake(subscriber: Subscriber): void {
    const wake = subscriber.wake
    subscriber.wake = null
    wake?.()
  }
}
