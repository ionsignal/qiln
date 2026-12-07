import type { OperationSupervisor } from '../../../../coordination'
import type { CapsuleOperationEventPublisher, CapsuleStateEventPublisher } from '../../events'
import { createOperationRequestHash } from '../shared'
import type { RuntimeRepository } from './persistence'
import type { RuntimeExecutor, RuntimeOperationType, RuntimeReceipt, SubmitRuntimeInput } from './types'

/**
 * Shares request identity, acceptance publication, and supervised scheduling.
 *
 * The repository discriminator controls receipt inference. Execution remains
 * delegated to the separately composed start or stop executor.
 */
export class RuntimeSubmission<TOperation extends RuntimeOperationType> {
  constructor(
    private readonly repository: Pick<RuntimeRepository<TOperation>, 'type' | 'accept'>,
    private readonly executor: RuntimeExecutor,
    private readonly supervisor: OperationSupervisor,
    private readonly operationEvents: CapsuleOperationEventPublisher,
    private readonly stateEvents: CapsuleStateEventPublisher,
  ) {}

  public async submit(input: SubmitRuntimeInput): Promise<RuntimeReceipt<TOperation>> {
    const requestHash = createOperationRequestHash(
      {
        operationType: this.repository.type,
        actor: input.actor,
        capsuleId: input.capsuleId,
      },
      `capsule ${this.repository.type} request`,
    )
    const acceptance = await this.repository.accept({
      ...input,
      requestHash,
    })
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
