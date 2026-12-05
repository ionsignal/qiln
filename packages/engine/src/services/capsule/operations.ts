import { and, asc, eq } from 'drizzle-orm'
import type { ZodError } from 'zod'
import {
  CapsuleCreateCommandName,
  CapsuleLifecycleCommandName,
  CapsuleOperationStatus,
  CapsuleOperationSummarySchema,
  GlobalError,
  GlobalErrorCode,
  TargetType,
  type CapsuleChannel,
  type CapsuleCreateInput,
  type CapsuleCreateOutput,
  type CapsuleDestroyOperationOutput,
  type CapsuleDestroyOptions,
  type CapsuleOperationFailure,
  type CapsuleOperationIdempotencyKey,
  type CapsuleOperationStatusValue,
  type CapsuleOperationSummary,
  type CapsuleTables,
  type TargetOwner,
} from '@qiln/core/server'
import type { EnginePersistence } from '../../persistence'
import type { CapsuleMutationIdentity } from './types'

const CLIENT_SAFE_FAILURE_CODE_PATTERN = /^[A-Z][A-Z0-9_:-]{0,127}$/
const DEFAULT_CLIENT_FAILURE_CODE = 'CAPSULE_OPERATION_FAILED'
const DEFAULT_CLIENT_CLEANUP_CODE = 'CAPSULE_OPERATION_CLEANUP_REQUIRED'

type CapsuleOperationSummaryRow = Pick<
  CapsuleTables['capsuleOperations']['$inferSelect'],
  | 'id'
  | 'capsuleId'
  | 'actorType'
  | 'actorId'
  | 'type'
  | 'status'
  | 'acceptedAt'
  | 'executionStartedAt'
  | 'providerMutationStartedAt'
  | 'completedAt'
  | 'failedAt'
  | 'failureCode'
  | 'failureMessage'
>

/**
 * Caller-supplied create fields. Owner target and actor provenance are trusted
 * Engine context, and Core owns the defaults for omitted fields.
 */
export type CapsuleCreateRequest = Omit<CapsuleCreateInput, 'target' | 'actor'>

/**
 * Trusted Engine destroy request after tRPC validates the Core destroy option
 * union. Administrator authorization remains part of mutation identity because
 * it is derived from authenticated Host context, not browser input.
 */
export type CapsuleDestroyRequest = {
  capsuleId: string
  idempotencyKey: CapsuleOperationIdempotencyKey
} & CapsuleDestroyOptions

function ownerTarget(ownerId: string): TargetOwner {
  return {
    type: TargetType.OWNER,
    id: ownerId,
  }
}

function toIso(value: Date | null): string | null {
  return value?.toISOString() ?? null
}

function validationError(message: string, operationId: string, error: ZodError): GlobalError {
  return new GlobalError(message, GlobalErrorCode.INTERNAL_ERROR, {
    operationId,
    validation: error.issues.map(issue => ({
      code: issue.code,
      path: issue.path.map(segment => String(segment)),
      message: issue.message,
    })),
  })
}

function clientSafeFailureCode(status: CapsuleOperationStatusValue, persistedCode: string): string {
  const normalizedCode = persistedCode.trim()
  if (CLIENT_SAFE_FAILURE_CODE_PATTERN.test(normalizedCode)) {
    return normalizedCode
  }
  return status === CapsuleOperationStatus.CLEANUP_REQUIRED ? DEFAULT_CLIENT_CLEANUP_CODE : DEFAULT_CLIENT_FAILURE_CODE
}

function clientSafeFailureMessage(status: CapsuleOperationStatusValue): string {
  if (status === CapsuleOperationStatus.CLEANUP_REQUIRED) {
    return 'This capsule operation requires manual cleanup and inspection.'
  }
  return 'The capsule operation failed.'
}

function toFailure(operation: CapsuleOperationSummaryRow): CapsuleOperationFailure | null {
  const { failedAt, failureCode, failureMessage } = operation
  if (failedAt === null && failureCode === null && failureMessage === null) {
    return null
  }
  if (failedAt === null || failureCode === null || failureMessage === null) {
    throw new GlobalError(
      'Durable capsule operation contains incomplete failure state.',
      GlobalErrorCode.INTERNAL_ERROR,
      {
        operationId: operation.id,
        operationStatus: operation.status,
        hasFailedAt: failedAt !== null,
        hasFailureCode: failureCode !== null,
        hasFailureMessage: failureMessage !== null,
      },
    )
  }
  return {
    code: clientSafeFailureCode(operation.status, failureCode),
    message: clientSafeFailureMessage(operation.status),
    occurredAt: failedAt.toISOString(),
  }
}

// TODO(projections): Define a shared convention for explicit, pure server-side projectors that map narrow
// persistence selections into Zod-validated, client-safe contracts without exposing provider diagnostics
// or secret fields.
function toSummary(operation: CapsuleOperationSummaryRow): CapsuleOperationSummary {
  const parsed = CapsuleOperationSummarySchema.safeParse({
    id: operation.id,
    capsuleId: operation.capsuleId,
    actor: {
      type: operation.actorType,
      id: operation.actorId,
    },
    type: operation.type,
    status: operation.status,
    acceptedAt: operation.acceptedAt.toISOString(),
    executionStartedAt: toIso(operation.executionStartedAt),
    providerMutationStartedAt: toIso(operation.providerMutationStartedAt),
    completedAt: toIso(operation.completedAt),
    failedAt: toIso(operation.failedAt),
    failure: toFailure(operation),
  })
  if (!parsed.success) {
    throw validationError(
      'Durable capsule operation state failed client-safe summary validation.',
      operation.id,
      parsed.error,
    )
  }
  return parsed.data
}

/**
 * Public Engine boundary for durable capsule operations.
 *
 * Mutation methods accept authority derived from authenticated Engine context.
 * Browser input never supplies owner or actor identity. Commands are submitted
 * through the Capsule Channel with both the authorized owner target and
 * immutable actor provenance.
 *
 * Mutation responses are durable acceptance receipts and do not claim that an
 * asynchronous provider mutation has completed. Receipts are validated by the
 * Capsule Channel.
 *
 * Read methods query PostgreSQL directly because durable operation state is
 * authoritative. Client summaries are projected locally from a narrow SQL
 * selection that deliberately excludes request hashes, idempotency keys,
 * operation-specific extension data, raw failure details, and provider
 * diagnostics.
 */
export class CapsuleOperationsService {
  constructor(
    private readonly persistence: EnginePersistence,
    private readonly channel: CapsuleChannel,
  ) {}

  public create(identity: CapsuleMutationIdentity, input: CapsuleCreateRequest): Promise<CapsuleCreateOutput> {
    return this.channel.command(CapsuleCreateCommandName.CAPSULE_CREATE, {
      target: ownerTarget(identity.ownerId),
      actor: identity.actor,
      ...input,
    })
  }

  /**
   * Submits normal or force capsule destruction through the durable Worker
   * operation path.
   *
   * Force authorization is evaluated against Host-derived request identity. The
   * authorization decision is intentionally not persisted as actor provenance
   * or forwarded to the Worker; the Worker receives only the existing validated
   * Core destroy option union.
   */
  public async destroy(
    identity: CapsuleMutationIdentity,
    input: CapsuleDestroyRequest,
  ): Promise<CapsuleDestroyOperationOutput> {
    if (input.force && !identity.isAdmin) {
      throw new GlobalError('Force destroy requires administrator authorization.', GlobalErrorCode.FORBIDDEN)
    }
    return await this.channel.command(CapsuleLifecycleCommandName.CAPSULE_DESTROY, {
      target: ownerTarget(identity.ownerId),
      actor: identity.actor,
      ...input,
    })
  }

  /**
   * Resolves one operation through its complete authenticated owner identity.
   *
   * The owner predicate is part of the SQL query so a foreign operation is
   * indistinguishable from a missing operation.
   */
  public async get(ownerId: string, operationId: string): Promise<CapsuleOperationSummary | null> {
    const operations = this.persistence.tables.capsuleOperations
    const [operation] = await this.selectSummaries()
      .where(and(eq(operations.id, operationId), eq(operations.ownerId, ownerId)))
      .limit(1)
    return operation ? toSummary(operation) : null
  }

  /**
   * Lists authoritative operation history for one owner-scoped capsule.
   *
   * Missing and foreign capsule identities both produce an empty result. This
   * avoids disclosing whether another owner's capsule exists.
   */
  public async list(ownerId: string, capsuleId: string): Promise<CapsuleOperationSummary[]> {
    const operations = this.persistence.tables.capsuleOperations
    const rows = await this.selectSummaries()
      .where(and(eq(operations.ownerId, ownerId), eq(operations.capsuleId, capsuleId)))
      .orderBy(asc(operations.acceptedAt), asc(operations.id))
    return rows.map(toSummary)
  }

  private selectSummaries() {
    const { db, tables } = this.persistence
    const operations = tables.capsuleOperations
    return db
      .select({
        id: operations.id,
        capsuleId: operations.capsuleId,
        actorType: operations.actorType,
        actorId: operations.actorId,
        type: operations.type,
        status: operations.status,
        acceptedAt: operations.acceptedAt,
        executionStartedAt: operations.executionStartedAt,
        providerMutationStartedAt: operations.providerMutationStartedAt,
        completedAt: operations.completedAt,
        failedAt: operations.failedAt,
        failureCode: operations.failureCode,
        failureMessage: operations.failureMessage,
      })
      .from(operations)
  }
}
