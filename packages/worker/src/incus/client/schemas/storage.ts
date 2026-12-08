import { z } from 'zod'

export const IncusVolumeConfigSchema = z.record(z.string(), z.string())

/**
 * Exact custom-volume metadata used by ownership and deletion proof.
 *
 * Additional Incus fields remain available without expanding mutation inputs.
 */
export const IncusCustomVolumeSchema = z
  .object({
    name: z.string().min(1),
    type: z.literal('custom'),
    content_type: z.literal('filesystem'),
    config: IncusVolumeConfigSchema,
  })
  .loose()

/**
 * Metadata for one explicitly addressed custom-volume snapshot.
 *
 * `created_at` is the identity evidence a volume source pin records.
 */
export const IncusCustomVolumeSnapshotSchema = z
  .object({
    name: z.string().min(1),
    created_at: z.string().min(1),
    config: IncusVolumeConfigSchema,
  })
  .loose()

/**
 * Copy source for a snapshot clone. `name` is `<volume>/<snapshot>`.
 */
export const IncusVolumeSourceSchema = z
  .object({
    name: z.string(),
    type: z.literal('copy'),
    pool: z.string(),
    project: z.string(),
  })
  .strict()

export const IncusVolumeCreatePayloadSchema = z
  .object({
    name: z.string(),
    type: z.literal('custom'),
    content_type: z.literal('filesystem').optional(),
    config: IncusVolumeConfigSchema.optional(),
  })
  .strict()

export const IncusVolumeClonePayloadSchema = z
  .object({
    name: z.string(),
    type: z.literal('custom'),
    source: IncusVolumeSourceSchema,
    config: IncusVolumeConfigSchema.optional(),
  })
  .strict()

/**
 * Narrow payload used by experimental Snapshot Capture.
 *
 * Expiry is deliberately omitted. Retention and snapshot deletion will be
 * operation-specific policy rather than implicit provider expiration.
 */
export const IncusCustomVolumeSnapshotCreatePayloadSchema = z
  .object({
    name: z.string().trim().min(1).max(255),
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
export type IncusVolumeClonePayload = z.infer<typeof IncusVolumeClonePayloadSchema>
export type IncusCustomVolumeSnapshotCreatePayload = z.infer<typeof IncusCustomVolumeSnapshotCreatePayloadSchema>
export type IncusFileDirectoryResponse = z.infer<typeof IncusFileDirectoryResponseSchema>
