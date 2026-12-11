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
 * Pool headroom is checked before acceptance, so a full pool refuses the
 * request instead of accepting an operation that cannot complete. Replays never
 * schedule a replacement executor.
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
    const requestHash = createOperationRequestHash(
      {
        operationType: CapsuleOperationType.SNAPSHOT_CREATE,
        ownerId: request.ownerId,
        actor: request.actor,
        capsuleId: request.capsuleId,
      },
      'Create Snapshot request',
    )
    await this.placement.assertSnapshotHeadroom()
    const acceptance = await this.repository.accept({
      ...request,
      requestHash,
    })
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
