import {
  CapsuleSnapshotCommandName,
  TargetType,
  type CapsuleChannel,
  type CapsuleSnapshotCreateInput,
  type CapsuleSnapshotCreateOutput,
  type CapsuleSnapshotListOutput,
} from '@qiln/core/server'
import type { EnginePersistence } from '../../persistence'
import { assertOwnedCapsule } from './access'
import type { CapsuleMutationIdentity } from './types'

export type CapsuleSnapshotCreateRequest = Pick<
  CapsuleSnapshotCreateInput,
  'capsuleId' | 'sourceBranchId' | 'idempotencyKey'
>

/**
 * Public Engine boundary for committed capsule snapshot history and Create
 * Snapshot submission.
 *
 * Snapshot commands are owner-targeted at the protocol layer. The Engine
 * derives owner and actor authority from authenticated context and proves local
 * capsule visibility before dispatch. The Worker independently verifies durable
 * ownership, aggregate state, offline source-branch eligibility, restoration
 * evidence, and the capsule-wide nonterminal-operation fence.
 *
 * Create returns only a durable acceptance or replay receipt. It does not wait
 * for managed-volume provider snapshots or the atomic commit of complete
 * restoration evidence.
 */
export class CapsuleSnapshotsService {
  constructor(
    private readonly persistence: EnginePersistence,
    private readonly channel: CapsuleChannel,
  ) {}

  public async list(ownerId: string, capsuleId: string): Promise<CapsuleSnapshotListOutput> {
    await assertOwnedCapsule(this.persistence, ownerId, capsuleId)
    return await this.channel.command(CapsuleSnapshotCommandName.SNAPSHOTS_LIST, {
      target: {
        type: TargetType.OWNER,
        id: ownerId,
      },
      capsuleId,
    })
  }

  /**
   * Submits Create Snapshot using authenticated owner and actor authority.
   *
   * Browser input supplies only domain identity and idempotency. Owner target,
   * actor provenance, provider identities, restoration pins, and all mutation
   * fences remain trusted server-side concerns.
   */
  public async create(
    identity: CapsuleMutationIdentity,
    input: CapsuleSnapshotCreateRequest,
  ): Promise<CapsuleSnapshotCreateOutput> {
    await assertOwnedCapsule(this.persistence, identity.ownerId, input.capsuleId)
    return await this.channel.command(CapsuleSnapshotCommandName.SNAPSHOT_CREATE, {
      target: {
        type: TargetType.OWNER,
        id: identity.ownerId,
      },
      actor: identity.actor,
      capsuleId: input.capsuleId,
      sourceBranchId: input.sourceBranchId,
      idempotencyKey: input.idempotencyKey,
    })
  }
}
