import { and, asc, eq } from 'drizzle-orm'
import {
  CapsuleCreateCommandName,
  CapsuleDestroyCommandName,
  CapsuleRuntimeCommandName,
  GlobalError,
  GlobalErrorCode,
  TargetType,
  toOperationSummary,
  type CapsuleChannel,
  type CapsuleCreateInput,
  type CapsuleCreateOutput,
  type CapsuleDestroyOperationOutput,
  type CapsuleDestroyOptions,
  type CapsuleOperationIdempotencyKey,
  type CapsuleOperationSummary,
  type CapsuleStartInput,
  type CapsuleStartOutput,
  type CapsuleStopOutput,
  type TargetOwner,
} from '@qiln/core/server'
import type { EnginePersistence } from '../../persistence'
import type { CapsuleMutationIdentity } from './types'

/**
 * Caller-supplied create fields. Owner target and actor provenance are trusted
 * Engine context, and Core owns the defaults for omitted fields.
 */
export type CapsuleCreateRequest = Omit<CapsuleCreateInput, 'target' | 'actor'>

/**
 * Start and stop share one request shape: the exact capsule and the caller's
 * idempotency key.
 */
export type CapsuleRuntimeRequest = Pick<CapsuleStartInput, 'capsuleId' | 'idempotencyKey'>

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
 * authoritative. Rows are projected through the shared Core summary, and the
 * SQL selection deliberately excludes request hashes, idempotency keys,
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
    return await this.channel.command(CapsuleDestroyCommandName.CAPSULE_DESTROY, {
      target: ownerTarget(identity.ownerId),
      actor: identity.actor,
      ...input,
    })
  }

  /**
   * Returns durable start acceptance or replay, not a confirmed online runtime.
   * Replay precedes mutable eligibility checks in the Worker.
   */
  public start(identity: CapsuleMutationIdentity, input: CapsuleRuntimeRequest): Promise<CapsuleStartOutput> {
    return this.channel.command(CapsuleRuntimeCommandName.CAPSULE_START, {
      target: ownerTarget(identity.ownerId),
      actor: identity.actor,
      ...input,
    })
  }

  /**
   * Returns durable stop acceptance or replay, not a confirmed offline runtime.
   * SSH closure, preview withdrawal, and runtime shutdown remain Worker-owned
   * execution steps after acceptance.
   */
  public stop(identity: CapsuleMutationIdentity, input: CapsuleRuntimeRequest): Promise<CapsuleStopOutput> {
    return this.channel.command(CapsuleRuntimeCommandName.CAPSULE_STOP, {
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
    return operation ? toOperationSummary(operation) : null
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
    return rows.map(toOperationSummary)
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
