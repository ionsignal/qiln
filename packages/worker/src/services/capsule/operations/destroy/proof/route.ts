import {
  CapsuleRouteHostSchema,
  createCapsuleBlueprintReference,
  createCapsuleRouteApplicationPin,
  verifyCapsuleRouteApplicationPin,
  type CapsuleBlueprintPin,
  type CapsuleDestroyResourcePlan,
} from '@qiln/core/server'
import { IncusError } from '../../../../../errors'
import { previewRouteId } from '../../../routing/preview/host'
import type { DestroyCapsule, DestroyPreview } from '../types'

export interface RouteProofInput {
  capsule: DestroyCapsule
  blueprint: CapsuleBlueprintPin
  server: string
  previews: readonly DestroyPreview[]
}

/**
 * Hostnames are historical configuration. Only the stable route ID is derived
 * during preview deletion; allocation's current base domain is irrelevant.
 */
export function routeTargets({ capsule, blueprint, server, previews }: RouteProofInput): CapsuleDestroyResourcePlan[] {
  return previews.map<CapsuleDestroyResourcePlan>(preview => {
    const application = verifyCapsuleRouteApplicationPin(preview.applicationPin)
    const historical = blueprint.blueprint.applications.find(candidate => candidate.name === preview.applicationName)
    if (
      !historical ||
      preview.ownerId !== capsule.ownerId ||
      preview.capsuleId !== capsule.id ||
      application.application.name !== preview.applicationName ||
      preview.providerRouteId !== previewRouteId(capsule.id, preview.applicationName) ||
      !CapsuleRouteHostSchema.safeParse(preview.host).success
    ) {
      throw new IncusError('Preview deletion identity is not bound to an owned historical capsule application.', 'CONFLICT', {
        previewId: preview.id,
      })
    }
    const expected = createCapsuleRouteApplicationPin({
      schemaVersion: 1,
      blueprint: createCapsuleBlueprintReference(blueprint),
      application: historical,
    })
    if (expected.digest !== application.digest) {
      throw new IncusError('Preview application evidence disagrees with capsule provenance.', 'CONFLICT', {
        previewId: preview.id,
      })
    }
    return {
      target: {
        kind: 'route',
        provider: 'caddy',
        server,
        routeId: preview.providerRouteId,
      },
      proof: {
        source: 'preview',
        previewId: preview.id,
        applicationName: preview.applicationName,
        applicationDigest: application.digest,
      },
    }
  })
}
