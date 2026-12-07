import { createHash } from 'node:crypto'
import { z } from 'zod'
import { CapsuleRouteHostSchema } from '@qiln/core/server'
import { CaddyPreviewRouteIdSchema } from '../../../../caddy'
import { IncusError } from '../../../../errors'
import type { PreviewIdentity } from './types'

function compactUuid(value: string): string {
  const parsed = z.uuid().safeParse(value)
  if (!parsed.success) {
    throw new IncusError('Preview identity requires a valid capsule UUID.', 'VALIDATION_ERROR', {
      capsuleId: value,
    })
  }
  return parsed.data.replaceAll('-', '').toLowerCase()
}

function applicationDigest(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 12)
}

/**
 * Stable provider identity is independent from hostname allocation.
 */
export function previewRouteId(capsuleId: string, applicationName: string): string {
  return CaddyPreviewRouteIdSchema.parse(`qiln-preview-${compactUuid(capsuleId)}-${applicationDigest(applicationName)}`)
}

/**
 * Allocates collision-resistant provider and hostname identities without using
 * mutable capsule names as infrastructure authority.
 */
export class PreviewHost {
  constructor(private readonly baseDomain: string) {}

  public create(capsuleId: string, applicationName: string): PreviewIdentity {
    const host = `preview-${compactUuid(capsuleId)}-${applicationDigest(applicationName)}.${this.baseDomain}`
    const parsedHost = CapsuleRouteHostSchema.safeParse(host)
    if (!parsedHost.success) {
      throw new IncusError('Generated preview hostname failed validation.', 'VALIDATION_ERROR', {
        capsuleId,
        applicationName,
        host,
      })
    }
    return {
      providerRouteId: previewRouteId(capsuleId, applicationName),
      host: parsedHost.data,
    }
  }
}
