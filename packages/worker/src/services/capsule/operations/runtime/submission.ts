import type { OperationSupervisor } from '../../../../coordination'
import type { IncusGpu } from '../../../../incus/client/resources'
import type { CapsuleOperationEventPublisher, CapsuleStateEventPublisher } from '../../events'
import { createOperationRequestHash } from '../shared'
import type { RuntimeRepository } from './persistence'
import type { RuntimeExecutor, RuntimeOperationType, RuntimeReceipt, SubmitRuntimeInput } from './types'

/**
 * Shares request identity, replay lookup, acceptance publication, and
 * supervised scheduling.
 *
 * The repository discriminator controls receipt inference. Execution remains
 * delegated to the separately composed start or stop executor.
 *
 * Only start supplies `gpuInventory`. It is read after the replay lookup, so a
 * replay never depends on a provider read, and before acceptance, so the
 * acceptance transaction stays provider-free.
 */
export class RuntimeSubmission<TOperation extends RuntimeOperationType> {
  constructor(
    private readonly repository: Pick<RuntimeRepository<TOperation>, 'type' | 'findReplay' | 'accept'>,
    private readonly executor: RuntimeExecutor,
    private readonly supervisor: OperationSupervisor,
    private readonly operationEvents: CapsuleOperationEventPublisher,
    private readonly stateEvents: CapsuleStateEventPublisher,
    private readonly gpuInventory?: () => Promise<readonly IncusGpu[]>,
  ) {}

  public async submit(input: SubmitRuntimeInput): Promise<RuntimeReceipt<TOperation>> {
    const request = {
      ...input,
      requestHash: createOperationRequestHash(
        {
          operationType: this.repository.type,
          actor: input.actor,
          capsuleId: input.capsuleId,
        },
        `capsule ${this.repository.type} request`,
      ),
    }
    const replay = await this.repository.findReplay(request)
    if (replay) {
      return replay
    }
    const acceptance = await this.repository.accept({ ...request, gpus: await this.gpuInventory?.() })
    if (!acceptance.newlyAccepted) {
      return acceptance.receipt
    }
    this.operationEvents.publishChanged(acceptance.operation)
    this.stateEvents.publishChanged(acceptance.operation.ownerId, acceptance.capsule)
    const operationId = acceptance.receipt.operationId

    // A rejected schedule leaves durable acceptance for startup abandonment.
    // Neither replay nor failed scheduling authorizes an untracked executor.
    this.supervisor.schedule(operationId, () => this.executor.execute(operationId))

    return acceptance.receipt
  }
}
