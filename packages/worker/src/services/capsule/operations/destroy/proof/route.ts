import {
  CapsuleRouteHostSchema,
  createCapsuleBlueprintReference,
  createCapsuleRouteApplicationPin,
  verifyCapsuleRouteApplicationPin,
  type CapsuleDestroyResourcePlan,
} from '@qiln/core/server'
import { IncusError } from '../../../../../errors'
import { previewRouteId } from '../../../routing/preview/host'
import type { DestroyBranchProof, DestroyPreview } from '../types'

export interface RouteProofInput {
  ownerId: string
  capsuleId: string
  server: string
  branches: ReadonlyMap<string, DestroyBranchProof>
  previews: readonly DestroyPreview[]
}

/**
 * Hostnames are historical configuration. Only the stable route ID is derived
 * during preview deletion; allocation's current base domain is irrelevant.
 */
export function routeTargets(input: RouteProofInput): CapsuleDestroyResourcePlan[] {
  return input.previews.map<CapsuleDestroyResourcePlan>(preview => {
    const branch = input.branches.get(preview.branchId)
    const application = verifyCapsuleRouteApplicationPin(preview.applicationPin)
    const historical = branch?.blueprint.blueprint.applications.find(
      candidate => candidate.name === preview.applicationName,
    )
    if (
      !branch ||
      !historical ||
      preview.ownerId !== input.ownerId ||
      preview.capsuleId !== input.capsuleId ||
      application.application.name !== preview.applicationName ||
      preview.providerRouteId !== previewRouteId(preview.branchId, preview.applicationName) ||
      !CapsuleRouteHostSchema.safeParse(preview.host).success
    ) {
      throw new IncusError(
        'Preview deletion identity is not bound to an owned historical branch application.',
        'CONFLICT',
        {
          previewId: preview.id,
        },
      )
    }
    const expected = createCapsuleRouteApplicationPin({
      schemaVersion: 1,
      blueprint: createCapsuleBlueprintReference(branch.blueprint),
      application: historical,
    })
    if (expected.digest !== application.digest) {
      throw new IncusError('Preview application evidence disagrees with branch provenance.', 'CONFLICT', {
        previewId: preview.id,
      })
    }
    return {
      target: {
        kind: 'route',
        provider: 'caddy',
        server: input.server,
        routeId: preview.providerRouteId,
      },
      proof: {
        source: 'preview',
        previewId: preview.id,
        branchId: preview.branchId,
        applicationName: preview.applicationName,
        applicationDigest: application.digest,
      },
    }
  })
}
