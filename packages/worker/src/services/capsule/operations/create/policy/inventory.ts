import { CapsuleResourceStatus, type CapsuleTables } from '@qiln/core/server'
import { IncusError } from '../../../../../errors'
import { assertCapsuleResourceInventoryMatches } from '../../../resource/inventory'
import { createResourceInventoryEntries } from '../resource/plan'
import type { ProjectService } from '../../../../project'
import type { CapsuleCreateResourcePlanner } from '../resource/plan'
import type { CapsuleCreateExecutionInput } from '../types'

type CapsuleRow = CapsuleTables['capsules']['$inferSelect']
type ResourceRow = CapsuleTables['capsuleResources']['$inferSelect']

export interface CapsuleCreateInventoryInspection {
  kind: 'absent' | 'complete' | 'inconsistent'
  untouched: boolean
  contradictions: string[]
}

/**
 * Reconstructs and validates create inventory from immutable creation evidence,
 * including the exact published source selected by a seed consumer.
 *
 * The recorded digest is evidence to verify, never a value to replace when
 * current planning rules no longer reproduce historical identities.
 */
export class CapsuleCreateInventoryPolicy {
  constructor(
    private readonly planner: CapsuleCreateResourcePlanner,
    private readonly projects: ProjectService,
  ) {}

  public plan(input: CapsuleCreateExecutionInput) {
    return this.planner.plan({
      namespace: this.projects.getNamespace(input.ownerId),
      capsuleId: input.capsuleId,
      name: input.name,
      cpu: input.cpu,
      memory: input.memory,
      blueprintPin: input.blueprintPin,
      rootfsImagePin: input.rootfsImagePin,
      placement: input.placementPin,
      volumeSources: input.volumeSources,
      seed: input.seed,
    })
  }

  public inspect(
    input: CapsuleCreateExecutionInput,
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
          createResourceInventoryEntries(this.plan(input)),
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
        resource.createdByOperationId !== input.operationId ||
        resource.lastOperationId !== input.operationId ||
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
    input: CapsuleCreateExecutionInput,
    capsule: CapsuleRow,
    resources: readonly ResourceRow[],
    requireUntouched = false,
  ): void {
    const inspection = this.inspect(input, capsule, resources)
    if (inspection.kind !== 'complete' || (requireUntouched && !inspection.untouched)) {
      throw new IncusError('Capsule create inventory does not satisfy its required durable evidence.', 'CONFLICT', {
        operationId: input.operationId,
        capsuleId: capsule.id,
        inventoryState: inspection.kind,
        untouched: inspection.untouched,
        requireUntouched,
        contradictions: inspection.contradictions,
      })
    }
  }
}
