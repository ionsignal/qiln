import { CapsuleResourceStatus, type CapsuleTables } from '@qiln/core/server'
import { IncusError } from '../../../../../errors'
import { readPins, readPlacement, readVolumeSources } from '../../../pins'
import { assertCapsuleResourceInventoryMatches } from '../../../resource/inventory'
import { createResourceInventoryEntries } from '../resource/plan'
import type { ProjectService } from '../../../../project'
import type { CapsuleCreateResourcePlanner } from '../resource/plan'

type CapsuleRow = CapsuleTables['capsules']['$inferSelect']
type ResourceRow = CapsuleTables['capsuleResources']['$inferSelect']

export interface CapsuleCreateInventoryInspection {
  kind: 'absent' | 'complete' | 'inconsistent'
  untouched: boolean
  contradictions: string[]
}

/**
 * Reconstructs and validates create inventory from the capsule's immutable
 * create input.
 *
 * The recorded digest is evidence to verify, never a value to replace when
 * current planning rules no longer reproduce historical identities.
 */
export class CapsuleCreateInventoryPolicy {
  constructor(
    private readonly planner: CapsuleCreateResourcePlanner,
    private readonly projects: ProjectService,
  ) {}

  public plan(capsule: CapsuleRow) {
    const pins = readPins(capsule)
    return this.planner.plan({
      namespace: this.projects.getNamespace(capsule.ownerId),
      capsuleId: capsule.id,
      name: capsule.name,
      cpu: capsule.cpu,
      memory: capsule.memory,
      blueprintPin: pins.blueprint,
      rootfsImagePin: pins.rootfsImagePin,
      placement: readPlacement(capsule),
      volumeSources: readVolumeSources(capsule),
    })
  }

  public inspect(
    operationId: string,
    capsule: CapsuleRow,
    resources: readonly ResourceRow[],
  ): CapsuleCreateInventoryInspection {
    if (capsule.resourceInventoryDigest === null && resources.length === 0) {
      return {
        kind: 'absent',
        untouched: true,
        contradictions: [],
      }
    }
    const contradictions: string[] = []
    if (capsule.resourceInventoryDigest === null) {
      contradictions.push('resource_inventory_digest_missing')
    } else {
      try {
        assertCapsuleResourceInventoryMatches(
          capsule.resourceInventoryDigest,
          createResourceInventoryEntries(this.plan(capsule)),
        )
        assertCapsuleResourceInventoryMatches(
          capsule.resourceInventoryDigest,
          resources.map(resource => ({
            provider: resource.provider,
            resourceType: resource.resourceType,
            resourceKey: resource.resourceKey,
            blueprintVolumeName: resource.blueprintVolumeName,
            cleanupPolicy: resource.cleanupPolicy,
            metadata: resource.metadata,
          })),
        )
      } catch {
        contradictions.push('resource_inventory_does_not_match_immutable_plan')
      }
    }
    for (const resource of resources) {
      if (
        resource.ownerId !== capsule.ownerId ||
        resource.capsuleId !== capsule.id ||
        resource.createdByOperationId !== operationId ||
        resource.lastOperationId !== operationId ||
        resource.provider !== 'incus'
      ) {
        contradictions.push(`resource_attribution_mismatch:${resource.id}`)
      }
    }
    if (contradictions.length > 0) {
      return {
        kind: 'inconsistent',
        untouched: false,
        contradictions,
      }
    }
    return {
      kind: 'complete',
      untouched: resources.every(
        resource =>
          resource.status === CapsuleResourceStatus.PLANNED &&
          resource.failureCode === null &&
          resource.failureMessage === null &&
          resource.failureDetails === null,
      ),
      contradictions: [],
    }
  }

  public assertComplete(
    operationId: string,
    capsule: CapsuleRow,
    resources: readonly ResourceRow[],
    requireUntouched = false,
  ): void {
    const inspection = this.inspect(operationId, capsule, resources)
    if (inspection.kind !== 'complete' || (requireUntouched && !inspection.untouched)) {
      throw new IncusError('Capsule create inventory does not satisfy its required durable evidence.', 'CONFLICT', {
        operationId,
        capsuleId: capsule.id,
        inventoryState: inspection.kind,
        untouched: inspection.untouched,
        requireUntouched,
        contradictions: inspection.contradictions,
      })
    }
  }
}
