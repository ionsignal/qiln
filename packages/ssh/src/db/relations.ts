import type { RelationsBuilderColumnBase } from 'drizzle-orm'
import type { RelationFragmentManyFn, RelationFragmentOneFn } from '@qiln/core/server'

interface RelationColumns {
  users: 'id'
  capsules: 'id'
  sshPublicKeys: 'id' | 'ownerUserId'
  sshCapsuleAccess: 'capsuleId'
  sshCapsuleGrants:
    | 'id'
    | 'publicKeyId'
    | 'keyOwnerUserId'
    | 'capsuleOwnerUserId'
    | 'boundByAdminUserId'
    | 'revokedByUserId'
    | 'capsuleId'
  sshTickets: 'id' | 'publicKeyId' | 'grantId' | 'userId' | 'capsuleId'
  sshRelays: 'ticketId' | 'publicKeyId' | 'userId' | 'capsuleId'
}

export type SshRelationHelpers = {
  one: {
    [TTable in keyof RelationColumns]: RelationFragmentOneFn<TTable>
  }
  many: {
    [TTable in keyof RelationColumns]: RelationFragmentManyFn<TTable>
  }
} & {
  [TTable in keyof RelationColumns]: {
    [TColumn in RelationColumns[TTable]]: RelationsBuilderColumnBase<TTable>
  }
}

/**
 * Contributes SSH relations to the Host's final Drizzle v1 relation graph.
 *
 * Relations expose durable identity and audit links. Transactional ownership,
 * administrator, eligibility, ticket, and relay checks remain policy concerns.
 */
export function defineSshRelations(helpers: SshRelationHelpers) {
  return {
    users: {
      sshPublicKeys: helpers.many.sshPublicKeys(),
      sshGrantsAsKeyOwner: helpers.many.sshCapsuleGrants({
        from: helpers.users.id,
        to: helpers.sshCapsuleGrants.keyOwnerUserId,
      }),
      sshGrantsAsCapsuleOwner: helpers.many.sshCapsuleGrants({
        from: helpers.users.id,
        to: helpers.sshCapsuleGrants.capsuleOwnerUserId,
      }),
      sshGrantsBoundAsAdmin: helpers.many.sshCapsuleGrants({
        from: helpers.users.id,
        to: helpers.sshCapsuleGrants.boundByAdminUserId,
      }),
      sshGrantsRevoked: helpers.many.sshCapsuleGrants({
        from: helpers.users.id,
        to: helpers.sshCapsuleGrants.revokedByUserId,
      }),
      sshTickets: helpers.many.sshTickets(),
      sshRelays: helpers.many.sshRelays(),
    },
    capsules: {
      sshAccess: helpers.one.sshCapsuleAccess({
        from: helpers.capsules.id,
        to: helpers.sshCapsuleAccess.capsuleId,
        optional: true,
      }),
      sshGrants: helpers.many.sshCapsuleGrants(),
      sshTickets: helpers.many.sshTickets(),
      sshRelays: helpers.many.sshRelays(),
    },
    sshPublicKeys: {
      owner: helpers.one.users({
        from: helpers.sshPublicKeys.ownerUserId,
        to: helpers.users.id,
        optional: false,
      }),
      grants: helpers.many.sshCapsuleGrants(),
      tickets: helpers.many.sshTickets(),
      relays: helpers.many.sshRelays(),
    },
    sshCapsuleAccess: {
      capsule: helpers.one.capsules({
        from: helpers.sshCapsuleAccess.capsuleId,
        to: helpers.capsules.id,
        optional: false,
      }),
    },
    sshCapsuleGrants: {
      publicKey: helpers.one.sshPublicKeys({
        from: helpers.sshCapsuleGrants.publicKeyId,
        to: helpers.sshPublicKeys.id,
        optional: false,
      }),
      keyOwner: helpers.one.users({
        from: helpers.sshCapsuleGrants.keyOwnerUserId,
        to: helpers.users.id,
        optional: false,
      }),
      capsuleOwner: helpers.one.users({
        from: helpers.sshCapsuleGrants.capsuleOwnerUserId,
        to: helpers.users.id,
        optional: false,
      }),
      boundByAdmin: helpers.one.users({
        from: helpers.sshCapsuleGrants.boundByAdminUserId,
        to: helpers.users.id,
        optional: false,
      }),
      revokedByUser: helpers.one.users({
        from: helpers.sshCapsuleGrants.revokedByUserId,
        to: helpers.users.id,
        optional: true,
      }),
      capsule: helpers.one.capsules({
        from: helpers.sshCapsuleGrants.capsuleId,
        to: helpers.capsules.id,
        optional: false,
      }),
      tickets: helpers.many.sshTickets(),
    },
    sshTickets: {
      publicKey: helpers.one.sshPublicKeys({
        from: helpers.sshTickets.publicKeyId,
        to: helpers.sshPublicKeys.id,
        optional: false,
      }),
      grant: helpers.one.sshCapsuleGrants({
        from: helpers.sshTickets.grantId,
        to: helpers.sshCapsuleGrants.id,
        optional: false,
      }),
      user: helpers.one.users({
        from: helpers.sshTickets.userId,
        to: helpers.users.id,
        optional: false,
      }),
      capsule: helpers.one.capsules({
        from: helpers.sshTickets.capsuleId,
        to: helpers.capsules.id,
        optional: false,
      }),
      relay: helpers.one.sshRelays({
        from: helpers.sshTickets.id,
        to: helpers.sshRelays.ticketId,
        optional: true,
      }),
    },
    sshRelays: {
      ticket: helpers.one.sshTickets({
        from: helpers.sshRelays.ticketId,
        to: helpers.sshTickets.id,
        optional: false,
      }),
      publicKey: helpers.one.sshPublicKeys({
        from: helpers.sshRelays.publicKeyId,
        to: helpers.sshPublicKeys.id,
        optional: false,
      }),
      user: helpers.one.users({
        from: helpers.sshRelays.userId,
        to: helpers.users.id,
        optional: false,
      }),
      capsule: helpers.one.capsules({
        from: helpers.sshRelays.capsuleId,
        to: helpers.capsules.id,
        optional: false,
      }),
    },
  }
}
