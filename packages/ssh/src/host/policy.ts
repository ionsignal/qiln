import type {
  SshAccessInitializationReason,
  SshAccessMutationOutput,
  SshAccessRevokeInput,
  SshCanonicalPublicKey,
  SshGatewayKeyEligibilityOutput,
  SshGrantSummary,
  SshOpenSshConfigOutput,
  SshPublicKeyRegistration,
  SshPublicKeySummary,
  SshRelayActivationOutput,
  SshRelayCloseOutput,
  SshRelayOpening,
  SshTicketIssueOutput,
} from '@qiln/core/server'
import { SshAccessService } from './access'
import { sshForbidden } from './errors'
import { SshGrantService } from './grants'
import { SshPublicKeyService } from './keys'
import { SshRelayCoordinator, type SshRelayCloser } from './relays'
import { SshTicketService } from './tickets'
import type { SshAuthorizedKeysSyncDispatcher } from './sync'
import type { SshPersistence } from '../db/persistence'
import type { SshPolicyConfig } from './types'

/**
 * Authority-gated SSH policy shared by RPC and gateway entrypoints.
 *
 * Services remain private so a caller cannot bypass runtime admission by
 * accessing a service directly. Accepted calls are tracked until completion
 * before the runtime releases its singleton authority.
 */
export class SshPolicy {
  private readonly keys: SshPublicKeyService
  private readonly grants: SshGrantService
  private readonly access: SshAccessService
  private readonly tickets: SshTicketService
  private readonly pending = new Set<Promise<unknown>>()

  private readonly relays: SshRelayCoordinator

  constructor(
    persistence: SshPersistence,
    private readonly config: SshPolicyConfig,
    authorizedKeysSync: SshAuthorizedKeysSyncDispatcher,
    private readonly assertAuthority: () => void,
  ) {
    this.relays = new SshRelayCoordinator(persistence, config.relayClosureTimeoutMs)
    this.keys = new SshPublicKeyService(persistence, this.relays, authorizedKeysSync)
    this.grants = new SshGrantService(persistence, this.relays, config, authorizedKeysSync)
    this.access = new SshAccessService(persistence, this.relays, authorizedKeysSync)
    this.tickets = new SshTicketService(persistence, this.relays, config.ticketTtlMs)
  }

  public setRelayCloser(closer: SshRelayCloser): void {
    this.relays.setCloser(closer)
  }

  public recoverGatewayRelays(gatewayInstanceId: string): Promise<number> {
    return this.run(() => this.relays.recoverGatewayRelays(gatewayInstanceId), true)
  }

  public registerPublicKey(userId: string, input: SshPublicKeyRegistration): Promise<SshPublicKeySummary> {
    return this.run(() => this.keys.register(userId, input), true)
  }

  public listPublicKeys(userId: string): Promise<SshPublicKeySummary[]> {
    return this.run(() => this.keys.list(userId), true)
  }

  public revokePublicKey(userId: string, publicKeyId: string): Promise<SshPublicKeySummary> {
    return this.run(() => this.keys.revoke(userId, publicKeyId), true)
  }

  public bindGrant(adminUserId: string, publicKeyId: string, capsuleId: string): Promise<SshGrantSummary> {
    return this.run(() => this.grants.bind(adminUserId, publicKeyId, capsuleId), true)
  }

  public revokeGrant(adminUserId: string, grantId: string): Promise<SshGrantSummary> {
    return this.run(() => this.grants.revoke(adminUserId, grantId), true)
  }

  public listGrants(adminUserId: string): Promise<SshGrantSummary[]> {
    return this.run(() => this.grants.listAll(adminUserId), true)
  }

  public generateOpenSshConfig(userId: string, publicKeyId: string): Promise<SshOpenSshConfigOutput> {
    return this.run(() => this.grants.generateOpenSshConfig(userId, publicKeyId), true)
  }

  /**
   * Initializes the fail-closed fence even when interactive SSH access is
   * disabled. Capsule creation must not depend on the optional SSH access
   * feature being enabled.
   */
  public initializeAccess(
    ownerUserId: string,
    capsuleId: string,
    reason: SshAccessInitializationReason,
  ): Promise<SshAccessMutationOutput> {
    return this.run(() => this.access.initializeBlocked(ownerUserId, capsuleId, reason))
  }

  public enableAccess(ownerUserId: string, capsuleId: string): Promise<SshAccessMutationOutput> {
    return this.run(() => this.access.enable(ownerUserId, capsuleId), true)
  }

  /**
   * Revocation is a safety operation rather than an access-granting operation
   * and therefore remains available while SSH is disabled. Lifecycle paths use
   * it to block access and close tickets and relays; only destruction also
   * retires grants.
   */
  public revokeAccess(ownerUserId: string, input: SshAccessRevokeInput): Promise<SshAccessMutationOutput> {
    return this.run(() => this.access.revoke(ownerUserId, input))
  }

  public checkGatewayKeyEligibility(key: SshCanonicalPublicKey): Promise<SshGatewayKeyEligibilityOutput> {
    return this.run(() => this.tickets.checkEligibility(key), true)
  }

  public issueGatewayTicket(key: SshCanonicalPublicKey): Promise<SshTicketIssueOutput> {
    return this.run(() => this.tickets.issue(key), true)
  }

  public redeemGatewayTicket(
    ticket: string,
    key: SshCanonicalPublicKey,
    gatewayInstanceId: string,
  ): Promise<SshRelayOpening> {
    return this.run(() => this.tickets.redeem(ticket, key, gatewayInstanceId), true)
  }

  public activateRelay(relayId: string, gatewayInstanceId: string): Promise<SshRelayActivationOutput> {
    return this.run(() => this.tickets.activate(relayId, gatewayInstanceId), true)
  }

  /**
   * Relay closure remains available after SSH has been disabled or runtime
   * admission has stopped. Cleanup of an already-opened relay must not depend
   * on permission to admit new work.
   */
  public closeRelay(relayId: string, gatewayInstanceId: string, reason: string): Promise<SshRelayCloseOutput> {
    return this.track(() => this.tickets.close(relayId, gatewayInstanceId, reason))
  }

  /**
   * Runtime admission must be stopped before draining. Gateway setup is drained
   * first so late redemption results cannot create untracked closure work.
   */
  public async drain(): Promise<void> {
    while (this.pending.size > 0) {
      await Promise.allSettled([...this.pending])
    }
  }

  private run<T>(operation: () => Promise<T>, requiresAccess = false): Promise<T> {
    this.assertAuthority()
    if (requiresAccess) {
      this.assertAccessEnabled()
    }
    return this.track(operation)
  }

  private async track<T>(operation: () => Promise<T>): Promise<T> {
    const completion = Promise.resolve().then(operation)
    this.pending.add(completion)
    try {
      return await completion
    } finally {
      this.pending.delete(completion)
    }
  }

  private assertAccessEnabled(): void {
    if (!this.config.enabled) {
      throw sshForbidden('SSH access is disabled by SSH policy.', {
        feature: 'ssh_access',
      })
    }
  }
}
