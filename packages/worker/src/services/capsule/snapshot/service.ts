import { CapsuleSnapshotListOutputSchema, toIsoTimestamp, type CapsuleSnapshotListOutput } from '@qiln/core/server'
import type { CapsuleSnapshotStore } from './store'

/**
 * Projects committed restoration history without exposing provider topology.
 *
 * A successful history read proves the committed restoration graph, not
 * application correctness or a detailed explanation of capsule changes.
 */
export class CapsuleSnapshotService {
  constructor(private readonly snapshots: CapsuleSnapshotStore) {}

  public async list(ownerId: string, capsuleId: string): Promise<CapsuleSnapshotListOutput> {
    const snapshots = await this.snapshots.list(ownerId, capsuleId)
    return CapsuleSnapshotListOutputSchema.parse(
      snapshots.map(snapshot => ({
        id: snapshot.id,
        capsuleId: snapshot.capsuleId,
        createdAt: toIsoTimestamp(snapshot.createdAt, 'createdAt'),
      })),
    )
  }
}
