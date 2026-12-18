import {
  CapsuleActorReferenceSchema,
  CapsuleOperationIdempotencyKeySchema,
  CapsuleOperationType,
  type CapsuleSnapshotCreateReceipt,
} from '@qiln/core/server'
import { z } from 'zod'
import { createOperationRequestHash } from '../shared/requestHash'
import type { OperationSupervisor } from '../../../../coordination'
import type { CapsuleOperationEventPublisher, CapsuleStateEventPublisher } from '../../events'
import type { PlacementService } from '../../placement'
import type { SnapshotExecutor } from './executor'
import type { SnapshotRepository } from './persistence'
import type { SnapshotSubmissionInput } from './types'

const SubmissionSchema = z
  .object({
    ownerId: z.uuid(),
    actor: CapsuleActorReferenceSchema,
    capsuleId: z.uuid(),
    idempotencyKey: CapsuleOperationIdempotencyKeySchema,
  })
  .strict()

/**
 * Returns durable acceptance or replay without waiting for provider execution.
 *
 * Replay resolves before any provider read, so an accepted request stays
 * replayable when the provider is unavailable or the pool fills. A new request
 * checks headroom in its capsule's pinned pool before acceptance. Replays
 * never schedule a replacement executor.
 */
export class SnapshotSubmission {
  constructor(
    private readonly repository: SnapshotRepository,
    private readonly executor: SnapshotExecutor,
    private readonly supervisor: OperationSupervisor,
    private readonly operationEvents: CapsuleOperationEventPublisher,
    private readonly stateEvents: CapsuleStateEventPublisher,
    private readonly placement: PlacementService,
  ) {}

  public async submit(input: SnapshotSubmissionInput): Promise<CapsuleSnapshotCreateReceipt> {
    const request = SubmissionSchema.parse(input)
    const acceptanceInput = {
      ...request,
      requestHash: createOperationRequestHash(
        {
          operationType: CapsuleOperationType.SNAPSHOT_CREATE,
          ownerId: request.ownerId,
          actor: request.actor,
          capsuleId: request.capsuleId,
        },
        'Create Snapshot request',
      ),
    }
    const preflight = await this.repository.preflight(acceptanceInput)
    if (preflight.kind === 'replay') {
      return preflight.acceptance.receipt
    }
    await this.placement.assertSnapshotHeadroom(preflight.pool)
    const acceptance = await this.repository.accept(acceptanceInput)
    if (!acceptance.newlyAccepted) {
      return acceptance.receipt
    }
    this.operationEvents.publishChanged(acceptance.operation)
    this.stateEvents.publishChanged(acceptance.operation.ownerId, acceptance.capsule)
    const operationId = acceptance.receipt.operationId
    this.supervisor.schedule(operationId, () => this.executor.execute(operationId))
    return acceptance.receipt
  }
}
