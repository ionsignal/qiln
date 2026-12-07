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

// Must finish inside the Worker's access-command budget, unlike the channel's
// own 60 second synchronization timeout.
const AWAITED_SYNC_TIMEOUT_MS = 15_000

/**
 * Non-authoritative SSH-to-Worker capsule authorized-key dispatcher.
 *
 * The key set is derived only from active grants joined to active registered
 * keys while the capsule's access fence is enabled, so a blocked capsule always
 * synchronizes an empty set. Delivery affects capsule-local SSH availability
 * only and never changes SSH grant, fence, ticket, or relay authority.
 */
export class SshAuthorizedKeysSyncDispatcher {
  private readonly deliveries = new Set<Promise<void>>()
  private stopped = false

  constructor(
    private readonly persistence: SshPersistence,
    private readonly channel: CapsuleNatsChannel,
    private readonly logger: SshSyncLogger,
  ) {}

  /**
   * Schedules one best-effort capsule key-file synchronization after its source
   * policy transaction has committed.
   *
   * The call intentionally cannot affect the mutation that triggered it. A
   * failed Worker delivery is logged without including canonical key material,
   * payload bytes, or digests.
   */
  public scheduleCapsule(ownerId: string, capsuleId: string): void {
    if (this.stopped) {
      return
    }
    const delivery = this.dispatch(ownerId, capsuleId)
      .catch((error: unknown) => {
        this.logger.warn(
          {
            ownerId,
            capsuleId,
            failureKind: this.failureKind(error),
          },
          '[SSH] Best-effort capsule authorized-key synchronization delivery failed.',
        )
      })
      .finally(() => {
        this.deliveries.delete(delivery)
      })
    this.deliveries.add(delivery)
  }

  /**
   * Delivers one synchronization within a bounded budget and reports failure.
   *
   * Reserved for lifecycle paths that must not proceed while a running capsule
   * may still hold keys it is no longer authorized to expose.
   */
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
      await Promise.race([this.dispatch(ownerId, capsuleId), timeout])
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer)
      }
    }
  }

  /**
   * The runtime drains policy calls first so committed mutations have already
   * scheduled their detached deliveries before this dispatcher stops.
   */
  public async stop(): Promise<void> {
    this.stopped = true
    await Promise.allSettled([...this.deliveries])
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
