import { and, eq } from 'drizzle-orm'
import {
  CapsuleSnapshotCommandName,
  GlobalError,
  GlobalErrorCode,
  TargetType,
  type CapsuleChannel,
  type CapsuleSnapshotCreateInput,
  type CapsuleSnapshotCreateOutput,
  type CapsuleSnapshotListOutput,
  type TargetOwner,
} from '@qiln/core/server'
import type { EnginePersistence } from '../persistence'
import type { CapsuleMutationIdentity } from '../types'

export type SnapshotCreateRequest = Pick<CapsuleSnapshotCreateInput, 'capsuleId' | 'idempotencyKey'>

function ownerTarget(ownerId: string): TargetOwner {
  return {
    type: TargetType.OWNER,
    id: ownerId,
  }
}

/**
 * Authenticated Engine boundary for committed snapshot history and Create
 * Snapshot submission.
 *
 * Owner and actor authority come from authenticated context, and local capsule
 * visibility is proven before dispatch. The Worker independently verifies
 * durable ownership, offline state, inventory, and restoration pins. Create
 * returns only a durable acceptance or replay receipt and does not wait for
 * provider work.
 */
export class SnapshotService {
  constructor(
    private readonly persistence: EnginePersistence,
    private readonly channel: CapsuleChannel,
  ) {}

  public async list(ownerId: string, capsuleId: string): Promise<CapsuleSnapshotListOutput> {
    await this.assertOwned(ownerId, capsuleId)
    return await this.channel.command(CapsuleSnapshotCommandName.SNAPSHOTS_LIST, {
      target: ownerTarget(ownerId),
      capsuleId,
    })
  }

  public async create(
    identity: CapsuleMutationIdentity,
    input: SnapshotCreateRequest,
  ): Promise<CapsuleSnapshotCreateOutput> {
    await this.assertOwned(identity.ownerId, input.capsuleId)
    return await this.channel.command(CapsuleSnapshotCommandName.SNAPSHOT_CREATE, {
      target: ownerTarget(identity.ownerId),
      actor: identity.actor,
      ...input,
    })
  }

  /**
   * Defense in depth at the authenticated Engine boundary. Missing and foreign
   * capsules are indistinguishable, and the Worker repeats this proof.
   */
  private async assertOwned(ownerId: string, capsuleId: string): Promise<void> {
    const { db, tables } = this.persistence
    const capsules = tables.capsules
    const [capsule] = await db
      .select({ id: capsules.id })
      .from(capsules)
      .where(and(eq(capsules.id, capsuleId), eq(capsules.ownerId, ownerId)))
      .limit(1)
    if (!capsule) {
      throw new GlobalError('Capsule not found or access denied.', GlobalErrorCode.NOT_FOUND, { capsuleId })
    }
  }
}
