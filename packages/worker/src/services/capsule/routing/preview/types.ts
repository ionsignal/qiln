import type {
  CapsuleLifecycleStatusValue,
  CapsuleRouteApplicationPin,
  CapsuleRouteConfigurationDigest,
  CapsuleRuntimeStatus,
  CapsuleTables,
} from '@qiln/core/server'
import type { CaddyPreviewRoute } from '../../../../caddy'

export type PreviewRecord = CapsuleTables['capsulePreviews']['$inferSelect']

export interface PreviewCapsule {
  id: string
  ownerId: string
  lifecycleStatus: CapsuleLifecycleStatusValue
  runtimeStatus: CapsuleRuntimeStatus | null
  runtimeIp: string | null
  operationBlocked: boolean
}

/**
 * Expected admission changes do not imply provider failure or uncertainty.
 *
 * A skipped result performs no allocation or apply-intent transition. Invalid
 * ownership, contradictory identity, and invalid pins remain errors.
 */
export type PreviewAdmission =
  | {
      kind: 'proceed'
      preview: PreviewRecord
    }
  | {
      kind: 'skipped'
      reason: 'operation_blocked' | 'lifecycle_changed' | 'runtime_changed' | 'withdrawal_requested'
    }

export interface PreviewIdentity {
  host: string
  providerRouteId: string
}

export interface PreviewPlan {
  previewId: string
  capsuleId: string
  applicationName: string
  application: CapsuleRouteApplicationPin
  host: string
  providerRouteId: string
  runtimeIp: string
  port: number
  verificationMethod: 'GET' | 'HEAD'
  verificationPath: string
  expectedStatuses: readonly number[]
  route: CaddyPreviewRoute
  configurationDigest: CapsuleRouteConfigurationDigest
  configuration: Record<string, unknown>
}
