import { and, asc, eq } from 'drizzle-orm'
import {
  SshAccessState,
  SshGrantStatus,
  SshPublicKeyStatus,
  createSshAuthorizedKeysSyncRequest,
  type CapsuleNatsChannel,
} from '@qiln/core/server'
import { sshInternal } from './errors'
import type { SshPersistence } from '../db/persistence'
import type { SshSyncLogger } from './types'

const AWAITED_SYNC_TIMEOUT_MS = 15_000

/**
 * Non-authoritative SSH-to-Worker capsule authorized-key dispatcher.
 */
export class SshAuthorizedKeysSyncDispatcher {
  private readonly deliveries = new Map<string, Promise<void>>()

  constructor(
    private readonly persistence: SshPersistence,
    private readonly channel: CapsuleNatsChannel,
    private readonly logger: SshSyncLogger,
  ) {}

  /**
   * Schedules one best-effort capsule key-file synchronization after its source
   * policy transaction has committed.
   */
  public scheduleCapsule(ownerId: string, capsuleId: string): void {
    void this.deliver(ownerId, capsuleId).catch((error: unknown) => {
      this.logger.warn(
        {
          ownerId,
          capsuleId,
          failureKind: this.failureKind(error),
        },
        '[SSH] Best-effort capsule authorized-key synchronization delivery failed.',
      )
    })
  }

  public async syncCapsule(ownerId: string, capsuleId: string): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(
          sshInternal('Timed out while synchronizing capsule authorized keys.', {
            capsuleId,
            timeoutMs: AWAITED_SYNC_TIMEOUT_MS,
          }),
        )
      }, AWAITED_SYNC_TIMEOUT_MS)
    })
    try {
      await Promise.race([this.deliver(ownerId, capsuleId), timeout])
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer)
      }
    }
  }

  public async drain(): Promise<void> {
    while (this.deliveries.size > 0) {
      await Promise.allSettled([...this.deliveries.values()])
    }
  }

  private deliver(ownerId: string, capsuleId: string): Promise<void> {
    const predecessor = this.deliveries.get(capsuleId) ?? Promise.resolve()
    const delivery: Promise<void> = predecessor
      .catch(() => undefined)
      .then(() => this.dispatch(ownerId, capsuleId))
      .finally(() => {
        if (this.deliveries.get(capsuleId) === delivery) {
          this.deliveries.delete(capsuleId)
        }
      })
    this.deliveries.set(capsuleId, delivery)
    return delivery
  }

  private async dispatch(ownerId: string, capsuleId: string): Promise<void> {
    const { db, tables } = this.persistence
    const { sshCapsuleGrants, sshPublicKeys, sshCapsuleAccess } = tables
    const keys = await db
      .select({
        algorithm: sshPublicKeys.algorithm,
        publicKeyBlob: sshPublicKeys.publicKeyBlob,
      })
      .from(sshCapsuleGrants)
      .innerJoin(sshPublicKeys, eq(sshPublicKeys.id, sshCapsuleGrants.publicKeyId))
      .innerJoin(sshCapsuleAccess, eq(sshCapsuleAccess.capsuleId, sshCapsuleGrants.capsuleId))
      .where(
        and(
          eq(sshCapsuleGrants.capsuleId, capsuleId),
          eq(sshCapsuleGrants.status, SshGrantStatus.ACTIVE),
          eq(sshPublicKeys.status, SshPublicKeyStatus.ACTIVE),
          eq(sshCapsuleAccess.state, SshAccessState.ENABLED),
        ),
      )
      .orderBy(asc(sshPublicKeys.algorithm), asc(sshPublicKeys.publicKeyBlob))
    const request = createSshAuthorizedKeysSyncRequest({
      ownerId,
      capsuleId,
      keyLines: keys.map(key => `${key.algorithm} ${key.publicKeyBlob}`),
    })
    await this.channel.syncSshAuthorizedKeys(request)
  }

  private failureKind(error: unknown): string {
    return error instanceof Error && error.name !== '' ? error.name : 'UnknownError'
  }
}
