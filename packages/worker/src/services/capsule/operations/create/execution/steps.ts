import { CapsuleCreatePhase } from './phases'

export const CapsuleCreateStepKey = {
  RESOLVE_SEED: CapsuleCreatePhase.RESOLVE_SEED,
  INITIALIZE_SSH_ACCESS_FENCE: CapsuleCreatePhase.INITIALIZE_SSH_ACCESS_FENCE,
  MATERIALIZE_RESOURCES: CapsuleCreatePhase.MATERIALIZE_RESOURCES,
  VERIFY_SOURCES: CapsuleCreatePhase.VERIFY_SOURCES,
  ENSURE_NAMESPACE: CapsuleCreatePhase.ENSURE_NAMESPACE,
  CREATE_INSTALLATION_VOLUME: CapsuleCreatePhase.CREATE_INSTALLATION_VOLUME,
  CREATE_INSTALLATION_INSTANCE: CapsuleCreatePhase.CREATE_INSTALLATION_INSTANCE,
  INSTALL_RECIPE: CapsuleCreatePhase.INSTALL_RECIPE,
  PUBLISH_SEED: CapsuleCreatePhase.PUBLISH_SEED,
  RECORD_BIND_MOUNTS: CapsuleCreatePhase.RECORD_BIND_MOUNTS,
  CREATE_VOLUMES: CapsuleCreatePhase.CREATE_VOLUMES,
  CREATE_INSTANCE: CapsuleCreatePhase.CREATE_INSTANCE,
  CONFIGURE_INSTANCE: CapsuleCreatePhase.CONFIGURE_INSTANCE,
  WRITE_PROVISIONING_FILES: CapsuleCreatePhase.WRITE_PROVISIONING_FILES,
  COMPLETE_CREATE: CapsuleCreatePhase.COMPLETE_CREATE,
} as const

export type CapsuleCreateStepKey = (typeof CapsuleCreateStepKey)[keyof typeof CapsuleCreateStepKey]

/**
 * These keys identify durable accounting records only. They are not resumable
 * checkpoints and never authorize an abandoned create operation to continue.
 */
export const CapsuleCreateStepKeys: readonly CapsuleCreateStepKey[] = Object.values(CapsuleCreateStepKey)
