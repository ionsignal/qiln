import { CapsuleSnapshotCommandName, type CapsuleChannel, type CapsuleSnapshotCreateInput } from '@qiln/core/server'
import { mutationAuthority, ownerTarget } from './authority'
import type { CapsuleMutationIdentity } from '../types'

export type SnapshotCreateRequest = Pick<CapsuleSnapshotCreateInput, 'capsuleId' | 'idempotencyKey'>

/**
 * Authenticated Engine boundary for committed snapshot history and Create
 * Snapshot submission.
 *
 * Owner and actor authority come from authenticated context. The Worker
 * independently proves capsule ownership, offline state, inventory, and
 * restoration pins, and treats missing and foreign capsules alike. Create
 * returns only a durable acceptance or replay receipt and does not wait for
 * provider work.
 */
export class SnapshotService {
  constructor(private readonly channel: CapsuleChannel) {}

  public list(ownerId: string, capsuleId: string) {
    return this.channel.command(CapsuleSnapshotCommandName.SNAPSHOTS_LIST, {
      target: ownerTarget(ownerId),
      capsuleId,
    })
  }

  public create(identity: CapsuleMutationIdentity, input: SnapshotCreateRequest) {
    return this.channel.command(CapsuleSnapshotCommandName.SNAPSHOT_CREATE, {
      ...input,
      ...mutationAuthority(identity),
    })
  }
}
