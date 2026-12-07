import { z } from 'zod'

export const CapsuleSnapshotTimestampSchema = z.string().datetime({
  offset: true,
})

/**
 * Client-safe committed snapshot summary.
 *
 * A returned row proves that Qiln committed the snapshot through Create
 * Snapshot and retained the restoration evidence needed to restore the capsule.
 * Provider references and diagnostics remain server-side.
 *
 * A snapshot does not claim to preserve mutable rootfs changes, external bind
 * mount contents, application correctness, Git history, file-level contents, or
 * a detailed change report.
 */
export const CapsuleSnapshotSummarySchema = z
  .object({
    id: z.uuid(),
    capsuleId: z.uuid(),
    createdAt: CapsuleSnapshotTimestampSchema,
  })
  .strict()

export const CapsuleSnapshotListOutputSchema = z.array(CapsuleSnapshotSummarySchema)

export type CapsuleSnapshotTimestamp = z.infer<typeof CapsuleSnapshotTimestampSchema>
export type CapsuleSnapshotSummary = z.infer<typeof CapsuleSnapshotSummarySchema>
export type CapsuleSnapshotListOutput = z.infer<typeof CapsuleSnapshotListOutputSchema>
