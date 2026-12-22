import {
  CapsuleOperationFailureCodeValues,
  type CapsuleFailureCode,
  type CapsuleOperationFailureCode,
} from '@qiln/core/server'
import { IncusError } from '../../../errors'

const operationCodes: ReadonlySet<CapsuleFailureCode> = new Set(CapsuleOperationFailureCodeValues)

function isOperationCode(code: CapsuleFailureCode | undefined): code is CapsuleOperationFailureCode {
  return code !== undefined && operationCodes.has(code)
}

/**
 * Selects the public catalog code persisted on a terminal operation.
 *
 * Cleanup dominates any specific reason, so an unresolved provider state is
 * never presented as an ordinary failure. A reason from another domain is not
 * a recordable operation outcome and falls back to the generic failure.
 */
export function operationFailureCode(error: unknown, cleanupRequired: boolean): CapsuleOperationFailureCode {
  if (cleanupRequired) {
    return 'OPERATION_CLEANUP_REQUIRED'
  }
  const reason = error instanceof IncusError ? error.reason : undefined
  return isOperationCode(reason) ? reason : 'OPERATION_FAILED'
}
