import type { RecipeStepKey } from '../../../../recipe/steps'

/**
 * Execution phases include durable accounting steps and work that has no step
 * row. Values also identify diagnostics and accounting records.
 */
export const CapsuleCreatePhase = {
  CLAIM_OPERATION: 'claim_operation',
  RESOLVE_SEED: 'resolve_seed',
  INITIALIZE_SSH_ACCESS_FENCE: 'initialize_ssh_access_fence',
  MATERIALIZE_RESOURCES: 'record_resource_inventory',
  VERIFY_SOURCES: 'verify_sources',
  COMMIT_PROVIDER_INTENT_FENCE: 'commit_provider_intent_fence',
  ENSURE_NAMESPACE: 'ensure_namespace',
  CREATE_INSTALLATION_VOLUME: 'create_installation_volume',
  CREATE_INSTALLATION_INSTANCE: 'create_installation_instance',
  BEGIN_PERSONALIZATION: 'begin_personalization',
  RECORD_BIND_MOUNTS: 'record_bind_mounts',
  CREATE_VOLUMES: 'create_volumes',
  CREATE_INSTANCE: 'create_instance',
  CONFIGURE_INSTANCE: 'configure_instance',
  WRITE_PROVISIONING_FILES: 'write_provisioning_files',
  COMPLETE_PERSONALIZATION: 'complete_personalization',
  COMPLETE_CREATE: 'complete_create',
  COMPENSATION: 'compensation',
  FAIL_BEFORE_PROVIDER_MUTATION: 'fail_before_provider_mutation',
  FAIL_AFTER_SUCCESSFUL_COMPENSATION: 'fail_after_successful_compensation',
  MARK_CLEANUP_REQUIRED: 'mark_cleanup_required',
  CLASSIFY_ABANDONED: 'startup_abandoned_operation_classification',
} as const

export type CapsuleCreatePhase = (typeof CapsuleCreatePhase)[keyof typeof CapsuleCreatePhase] | RecipeStepKey
