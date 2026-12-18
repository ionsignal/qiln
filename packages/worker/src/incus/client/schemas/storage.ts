import { z } from 'zod'

export const INCUS_NO_EXPIRY = '0001-01-01T00:00:00Z'

export const IncusVolumeConfigSchema = z.record(z.string(), z.string())

/**
 * Exact custom-volume metadata used by ownership and deletion proof.
 *
 * Additional Incus fields remain available without expanding mutation inputs.
 */
export const IncusCustomVolumeSchema = z
  .object({
    name: z.string().min(1),
    project: z.string().min(1),
    type: z.literal('custom'),
    content_type: z.literal('filesystem'),
    created_at: z.string().datetime({ offset: true }),
    config: IncusVolumeConfigSchema,
  })
  .loose()

/**
 * Metadata for one explicitly addressed custom-volume snapshot.
 *
 * `created_at` is the identity evidence a volume source pin records.
 * Publication additionally requires explicit non-expiring retention evidence.
 */
export const IncusCustomVolumeSnapshotSchema = z
  .object({
    name: z.string().min(1),
    created_at: z.string().datetime({ offset: true }),
    content_type: z.literal('filesystem'),
    expires_at: z.string().datetime({ offset: true }).nullable().optional(),
    config: IncusVolumeConfigSchema,
  })
  .loose()

/**
 * A local, volume-only copy. The source can be a complete volume or one exact
 * snapshot. Neither operation imports unrelated source snapshot history.
 */
export const IncusVolumeSourceSchema = z
  .object({
    name: z.string().min(1),
    type: z.literal('copy'),
    pool: z.string().min(1),
    project: z.string().min(1),
    volume_only: z.literal(true),
  })
  .strict()

export const IncusVolumeCreatePayloadSchema = z
  .object({
    name: z.string().min(1),
    type: z.literal('custom'),
    content_type: z.literal('filesystem'),
    config: IncusVolumeConfigSchema.optional(),
  })
  .strict()

export const IncusVolumeCopyPayloadSchema = IncusVolumeCreatePayloadSchema.extend({
  source: IncusVolumeSourceSchema,
}).strict()

/**
 * Ordinary capsule snapshots retain their existing provider policy. Shared
 * seed publication explicitly overrides inherited snapshot expiration.
 */
export const IncusCustomVolumeSnapshotCreatePayloadSchema = z
  .object({
    name: z.string().trim().min(1).max(255),
    expires_at: z.literal(INCUS_NO_EXPIRY).optional(),
  })
  .strict()

/**
 * Directory response returned by the Incus Files API.
 *
 * Incus returns the listing inside its normal synchronous response envelope,
 * rather than as a bare string array. Individual names receive additional
 * canonical and traversal-safety validation in the instance Files client.
 */
export const IncusFileDirectoryResponseSchema = z.object({
  type: z.literal('sync'),
  status: z.string(),
  status_code: z.number(),
  metadata: z.array(z.string()),
})

export type IncusVolumeCreatePayload = z.infer<typeof IncusVolumeCreatePayloadSchema>
export type IncusCustomVolume = z.infer<typeof IncusCustomVolumeSchema>
export type IncusCustomVolumeSnapshot = z.infer<typeof IncusCustomVolumeSnapshotSchema>
export type IncusVolumeCopyPayload = z.infer<typeof IncusVolumeCopyPayloadSchema>
export type IncusCustomVolumeSnapshotCreatePayload = z.infer<typeof IncusCustomVolumeSnapshotCreatePayloadSchema>
export type IncusFileDirectoryResponse = z.infer<typeof IncusFileDirectoryResponseSchema>
