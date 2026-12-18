import type { CapsuleBlueprintPin, CapsuleRootfsImagePin, CapsuleSnapshotResourceReference, CapsuleTables } from '@qiln/core/server'

/**
 * Committed restoration evidence read by snapshot history and fork consumers.
 *
 * The source capsule supplies the write-once reconstruction pins and sizing.
 * The recipient resolves its own placement. Provider references remain
 * server-side and do not describe file contents, Git state, external bind
 * contents, or application correctness.
 */
export type CapsuleSnapshotRecord = CapsuleTables['capsuleSnapshots']['$inferSelect'] & {
  blueprintPin: CapsuleBlueprintPin
  rootfsImagePin: CapsuleRootfsImagePin
  cpu: string
  memory: string
  resources: CapsuleSnapshotResourceReference[]
}
