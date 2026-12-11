import type { CapsuleBlueprint, CapsuleSnapshotResourceReference, CapsuleTables } from '@qiln/core/server'

/**
 * Committed restoration evidence read by snapshot history and fork consumers.
 *
 * `blueprint` is the source capsule's pinned Blueprint, which fork uses to
 * resolve its own placement. Provider references remain server-side. They do
 * not describe file contents, Git state, external bind contents, or application
 * correctness.
 */
export type CapsuleSnapshotRecord = CapsuleTables['capsuleSnapshots']['$inferSelect'] & {
  blueprint: CapsuleBlueprint
  resources: CapsuleSnapshotResourceReference[]
}
