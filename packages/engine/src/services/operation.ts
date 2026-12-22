import {
  CapsuleReadCommandName,
  type CapsuleChannel,
  type CapsuleOperationsListInput,
} from '@qiln/core/server'
import { ownerTarget } from './authority'

export type OperationListRequest = Omit<CapsuleOperationsListInput, 'target'>

/**
 * Authenticated Engine boundary for the durable operation ledger.
 *
 * The owner target comes from authenticated context and is spread after
 * request input, so a caller can never override it. The Worker treats missing
 * and foreign operations alike.
 */
export class OperationService {
  constructor(private readonly channel: CapsuleChannel) {}

  public list(ownerId: string, input: OperationListRequest) {
    return this.channel.command(CapsuleReadCommandName.CAPSULE_OPERATIONS_LIST, {
      ...input,
      target: ownerTarget(ownerId),
    })
  }

  public detail(ownerId: string, operationId: string) {
    return this.channel.command(CapsuleReadCommandName.CAPSULE_OPERATION_DETAIL, {
      target: ownerTarget(ownerId),
      operationId,
    })
  }
}
