import {
  CapsuleBlueprintIdentifierSchema,
  CapsuleResourceInventoryDigestSchema,
  CapsuleResourceType,
  compareStrings,
  digestCanonicalJsonValue,
  type CapsuleBlueprintIdentifier,
  type CapsuleResourceCleanupPolicyValue,
  type CapsuleResourceInventoryDigest,
  type CapsuleResourceTypeValue,
} from '@qiln/core/server'
import { IncusError } from '../../../errors'

const RESOURCE_INVENTORY_SCHEMA_VERSION = 1

export interface CapsuleResourceInventoryEntry {
  provider: string
  resourceType: CapsuleResourceTypeValue
  resourceKey: string
  blueprintVolumeName: CapsuleBlueprintIdentifier | null
  cleanupPolicy: CapsuleResourceCleanupPolicyValue
  metadata: unknown
}

interface CanonicalInventoryEntry {
  provider: string
  resourceType: CapsuleResourceTypeValue
  resourceKey: string
  blueprintVolumeName: CapsuleBlueprintIdentifier | null
  cleanupPolicy: CapsuleResourceCleanupPolicyValue
  metadata: Record<string, unknown>
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function validationError(message: string, context: string, details: Record<string, unknown>): IncusError {
  return new IncusError(message, 'VALIDATION_ERROR', {
    context,
    ...details,
  })
}

function normalizeBlueprintVolumeName(entry: CapsuleResourceInventoryEntry, context: string) {
  const requiresName =
    entry.resourceType === CapsuleResourceType.ZFS_VOLUME || entry.resourceType === CapsuleResourceType.BIND_MOUNT
  if (!requiresName) {
    if (entry.blueprintVolumeName !== null) {
      throw validationError('Capsule resource type cannot retain a blueprint volume identity.', context, {
        resourceType: entry.resourceType,
        resourceKey: entry.resourceKey,
        blueprintVolumeName: entry.blueprintVolumeName,
      })
    }
    return null
  }
  const parsed = CapsuleBlueprintIdentifierSchema.safeParse(entry.blueprintVolumeName)
  if (!parsed.success) {
    throw validationError(
      'Managed volume and bind-mount resources require a valid blueprint volume identity.',
      context,
      {
        resourceType: entry.resourceType,
        resourceKey: entry.resourceKey,
        blueprintVolumeName: entry.blueprintVolumeName,
      },
    )
  }
  return parsed.data
}

function normalizeEntries(entries: readonly CapsuleResourceInventoryEntry[], context: string) {
  const identities = new Set<string>()
  const normalized = entries.map((entry, index) => {
    const entryContext = `${context}.resources[${index}]`
    if (entry.provider.trim() === '') {
      throw validationError('Capsule resource inventory provider cannot be empty.', entryContext, {
        resourceKey: entry.resourceKey,
      })
    }
    if (entry.resourceKey.trim() === '') {
      throw validationError('Capsule resource inventory key cannot be empty.', entryContext, {
        provider: entry.provider,
      })
    }
    if (!isPlainRecord(entry.metadata)) {
      throw validationError('Capsule resource inventory metadata must be a plain JSON object.', entryContext, {
        provider: entry.provider,
        resourceKey: entry.resourceKey,
      })
    }
    const blueprintVolumeName = normalizeBlueprintVolumeName(entry, entryContext)
    const identity = `${entry.provider}\u0000${entry.resourceKey}`
    if (identities.has(identity)) {
      throw validationError('Capsule resource inventory contains a duplicate resource identity.', entryContext, {
        provider: entry.provider,
        resourceKey: entry.resourceKey,
      })
    }
    identities.add(identity)
    const canonical: CanonicalInventoryEntry = {
      provider: entry.provider,
      resourceType: entry.resourceType,
      resourceKey: entry.resourceKey,
      blueprintVolumeName,
      cleanupPolicy: entry.cleanupPolicy,
      metadata: entry.metadata,
    }
    return { identity, canonical }
  })
  normalized.sort((left, right) => compareStrings(left.identity, right.identity))
  return normalized.map(item => item.canonical)
}

/**
 * Produces the immutable identity digest for all resources planned for one
 * capsule. Mutable runtime state is deliberately excluded so normal resource
 * status transitions do not invalidate the creation-time proof.
 *
 * Blueprint volume identity is included because it links managed-volume
 * restoration and external bind configuration to the historical Blueprint.
 */
export function createCapsuleResourceInventoryDigest(
  entries: readonly CapsuleResourceInventoryEntry[],
  context: string,
): CapsuleResourceInventoryDigest {
  const digest = digestCanonicalJsonValue(
    {
      schemaVersion: RESOURCE_INVENTORY_SCHEMA_VERSION,
      resources: normalizeEntries(entries, context),
    },
    { context },
  )
  const parsed = CapsuleResourceInventoryDigestSchema.safeParse(digest)
  if (!parsed.success) {
    throw validationError('Generated capsule resource inventory digest failed validation.', context, { digest })
  }
  return parsed.data
}

/**
 * Verifies that a capsule's current durable resource ledger exactly matches the
 * resource inventory planned before its first provider mutation. A mismatch is
 * uncertain ownership, not a reason to inspect live Incus state.
 */
export function assertCapsuleResourceInventoryMatches(
  expectedDigest: string,
  entries: readonly CapsuleResourceInventoryEntry[],
): CapsuleResourceInventoryDigest {
  const expected = CapsuleResourceInventoryDigestSchema.safeParse(expectedDigest)
  if (!expected.success) {
    throw new IncusError('Capsule resource inventory proof is invalid. Manual review is required.', 'CONFLICT', {
      expectedDigest,
    })
  }
  let actualDigest: CapsuleResourceInventoryDigest
  try {
    actualDigest = createCapsuleResourceInventoryDigest(entries, 'capsule durable resource inventory')
  } catch (error: unknown) {
    throw new IncusError('Capsule durable resource inventory is invalid. Manual review is required.', 'CONFLICT', {
      expectedDigest: expected.data,
      resourceCount: entries.length,
      reason: error instanceof Error ? error.message : 'Unknown inventory normalization failure.',
    })
  }
  if (actualDigest !== expected.data) {
    throw new IncusError(
      'Capsule durable resource inventory does not match its recorded creation plan. Manual review is required.',
      'CONFLICT',
      {
        expectedDigest: expected.data,
        actualDigest,
        resourceCount: entries.length,
      },
    )
  }
  return actualDigest
}
