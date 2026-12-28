import { GlobalError, GlobalErrorCode } from '../errors'
import { CapsuleFailureCodeSchema, type CapsuleFailure, type CapsuleFailureCode } from '../schemas/capsule/failure'
import { toIsoTimestamp } from '../utils/time'

interface FailureText {
  message: string
  guidance: string | null
}

/**
 * Client-facing text for every public failure code. It stays server-side so
 * wording can change without changing the client contract.
 */
const catalog = {
  OPERATION_FAILED: {
    message: 'The capsule operation failed.',
    guidance: 'Review the capsule state and submit the operation again.',
  },
  OPERATION_CLEANUP_REQUIRED: {
    message: 'The capsule operation stopped with an unresolved provider state.',
    guidance: 'An operator must inspect and clean up the capsule before it can be used again.',
  },
  OPERATION_ABANDONED: {
    message: 'The capsule operation was interrupted when the Worker restarted.',
    guidance: 'Submit the operation again.',
  },
  RECIPE_INSTALLATION_FAILED: {
    message: 'The recipe could not check out its repositories or install the application.',
    guidance: 'Review the recipe revision before creating another capsule from this Blueprint.',
  },
  SEED_UNAVAILABLE: {
    message: 'The shared installation this capsule waited for was not published.',
    guidance: 'Create the capsule again. Contact an operator if the shared installation remains unavailable.',
  },
  SOURCE_CHANGED: {
    message: 'A pinned volume source changed after the capsule was accepted.',
    guidance: 'Create the capsule again from the current Blueprint or snapshot.',
  },
  RUNTIME_MISSING: {
    message: 'The capsule runtime instance is missing.',
    guidance: 'An operator must inspect the capsule.',
  },
  RUNTIME_STATE_UNSUPPORTED: {
    message: 'The capsule runtime is in an unsupported state.',
    guidance: 'Qiln keeps observing the runtime. Contact an operator if this persists.',
  },
  RUNTIME_OBSERVATION_UNAVAILABLE: {
    message: 'Qiln could not observe the capsule runtime.',
    guidance: 'Qiln keeps observing the runtime. Contact an operator if this persists.',
  },
  PREVIEW_VERIFICATION_FAILED: {
    message: 'The preview failed verification.',
    guidance: 'Qiln retries verification while the capsule is online.',
  },
  PREVIEW_ROUTE_REJECTED: {
    message: 'The preview route change was rejected.',
    guidance: 'Qiln retries the route on its next reconciliation pass.',
  },
  PREVIEW_CLEANUP_REQUIRED: {
    message: 'The preview route is in an unresolved state.',
    guidance: 'An operator must inspect the preview route.',
  },
  CAPSULE_NAME_TAKEN: {
    message: 'A capsule with this name already exists.',
    guidance: 'Choose a different capsule name.',
  },
  GPU_UNAVAILABLE: {
    message: 'Not enough GPUs are available for this capsule.',
    guidance: 'Try again after a GPU capsule stops, or contact an operator.',
  },
  STORAGE_UNAVAILABLE: {
    message: 'The host does not have enough storage for this request.',
    guidance: 'Destroy unused capsules or contact an operator.',
  },
} satisfies Record<CapsuleFailureCode, FailureText>

/**
 * Projects one known code at the instant it occurred.
 */
export function describeCapsuleFailure(code: CapsuleFailureCode, occurredAt: Date): CapsuleFailure {
  return {
    code,
    ...catalog[code],
    occurredAt: toIsoTimestamp(occurredAt, 'occurredAt'),
  }
}

/**
 * Projects a persisted failure code and timestamp. An absent pair projects to
 * null. A partial pair or an unknown code is durable-state corruption.
 */
export function toCapsuleFailure(code: string | null, occurredAt: Date | null): CapsuleFailure | null {
  if (code === null && occurredAt === null) {
    return null
  }
  if (code === null || occurredAt === null) {
    throw new GlobalError('Durable state contains incomplete failure evidence.', GlobalErrorCode.INTERNAL_ERROR)
  }
  return describeCapsuleFailure(CapsuleFailureCodeSchema.parse(code), occurredAt)
}
