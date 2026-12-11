import { and, eq, inArray, isNull } from 'drizzle-orm'
import {
  CapsuleOperationStatus,
  CapsuleOperationType,
  type CapsulePersistence,
  type CapsuleRuntimeStatus,
  type CapsuleState,
  type CapsuleTables,
  type CapsuleTransaction,
} from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { IncusError, isUniqueConstraintViolation } from '../../../../errors'
import { createFailureDetails, failureCodeFromUnknown, failureMessageFromUnknown } from '../../failures'
import { lockCapsule, lockOperation } from '../../locks'
import { assignedGpus, releaseGpus, reserveGpus } from '../../placement'
import { toJsonObject } from '../../persistence/json'
import { assertOperationReplayIdentity, toCapsuleState } from '../shared'
import { classify, definitions, inspectOperation, isActive, isNonterminal, receipt, transition } from './policy'
import type { PreviewGate } from '../../routing/preview/gate'
import type {
  AcceptRuntimeInput,
  LockedRuntimeOperation,
  RuntimeAcceptance,
  RuntimeCapsuleRow,
  RuntimeExecutionInput,
  RuntimeFailureInput,
  RuntimeOperationRow,
  RuntimeOperationType,
  RuntimeReceipt,
  RuntimeTransition,
} from './types'

const NONTERMINAL_STATUSES = [CapsuleOperationStatus.ACCEPTED, CapsuleOperationStatus.RUNNING] as const

export type RuntimeRepositoryOptions<
  TOperation extends RuntimeOperationType,
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> = {
  type: TOperation
  persistence: CapsulePersistence<TDatabase, TTables>
} & (
  | {
      type: 'start'
      previews?: never
    }
  | {
      type: 'stop'
      previews: PreviewGate<TDatabase, TTables>
    }
)

/**
 * Discriminator-bound persistence for one capsule runtime operation (start or
 * stop): acceptance, claim, provider fences, confirmation, completion, and
 * failure classification.
 *
 * Every transaction locks capsule → operation. This repository performs no
 * provider or Host SSH calls. Start's intermediate online write and stop's
 * preview prerequisite remain explicit.
 *
 * GPU cards are held from start acceptance until a proven-offline outcome:
 * stop completion, or a start failure that restored the offline capsule. A
 * cleanup-required capsule keeps its cards.
 */
export class RuntimeRepository<
  TOperation extends RuntimeOperationType,
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  public readonly type: TOperation

  private readonly persistence: CapsulePersistence<TDatabase, TTables>
  private readonly previews?: PreviewGate<TDatabase, TTables>

  constructor(options: RuntimeRepositoryOptions<TOperation, TDatabase, TTables>) {
    if (options.type === CapsuleOperationType.STOP && !options.previews) {
      throw new Error('Runtime stop persistence requires the transactional preview gate.')
    }
    this.type = options.type
    this.persistence = options.persistence
    this.previews = options.previews
  }

  /**
   * Unlocked, so a replay never depends on provider reads. `accept` repeats the
   * lookup under the capsule lock.
   */
  public async findReplay(input: AcceptRuntimeInput): Promise<RuntimeReceipt<TOperation> | null> {
    const operation = await this.persistence.db.transaction(tx => this.lookup(tx, input))
    return operation && receipt(this.type, operation, true)
  }

  public async accept(input: AcceptRuntimeInput): Promise<RuntimeAcceptance<TOperation>> {
    const { capsules, capsuleOperations } = this.persistence.tables
    const definition = definitions[this.type]
    try {
      return await this.persistence.db.transaction(async tx => {
        const capsule = await lockCapsule<TDatabase>(tx, this.persistence.tables, input.ownerId, input.capsuleId)
        const replay = await this.replay(tx, input, capsule)
        if (replay) {
          return replay
        }
        if (!isActive(capsule)) {
          throw new IncusError('Runtime operations require an active capsule.', 'CONFLICT', {
            capsuleId: capsule.id,
            lifecycleStatus: capsule.lifecycleStatus,
          })
        }
        if (capsule.runtimeStatus !== definition.initial) {
          throw new IncusError(`Capsule cannot ${definition.action} from '${capsule.runtimeStatus}'.`, 'CONFLICT', {
            capsuleId: capsule.id,
            runtimeStatus: capsule.runtimeStatus,
          })
        }
        const [operation] = await tx
          .insert(capsuleOperations)
          .values({
            ownerId: input.ownerId,
            actorType: input.actor.type,
            actorId: input.actor.id,
            capsuleId: capsule.id,
            type: definition.type,
            status: CapsuleOperationStatus.ACCEPTED,
            idempotencyKey: input.idempotencyKey,
            requestHash: input.requestHash,
          })
          .returning()
        if (this.type === CapsuleOperationType.START) {
          await reserveGpus(tx, this.persistence.tables, input.gpus ?? [], capsule, operation.id)
        }
        const [accepted] = await tx
          .update(capsules)
          .set({ runtimeStatus: definition.accepted, updatedAt: new Date() })
          .where(eq(capsules.id, capsule.id))
          .returning()
        return this.result(operation, accepted, true)
      })
    } catch (error: unknown) {
      if (!isUniqueConstraintViolation(error)) {
        throw error
      }
      const replay = await this.persistence.db.transaction(async tx => {
        const capsule = await lockCapsule<TDatabase>(tx, this.persistence.tables, input.ownerId, input.capsuleId)
        return await this.replay(tx, input, capsule)
      })
      if (replay) {
        return replay
      }
      throw new IncusError(
        'The capsule already has a nonterminal operation or the idempotency key conflicts with another request.',
        'CONFLICT',
        {
          capsuleId: input.capsuleId,
          operationType: this.type,
        },
      )
    }
  }

  public async load(operationId: string): Promise<RuntimeExecutionInput> {
    return await this.persistence.db.transaction(async tx => {
      const { operation } = await this.ready(tx, operationId, 'accepted', 'absent', [
        definitions[this.type].accepted,
      ])
      return {
        operationId: operation.id,
        ownerId: operation.ownerId,
        capsuleId: operation.capsuleId,
        gpus: await assignedGpus(tx, this.persistence.tables, operation.capsuleId),
      }
    })
  }

  public async claim(operationId: string): Promise<RuntimeTransition> {
    const operations = this.persistence.tables.capsuleOperations
    return await this.persistence.db.transaction(async tx => {
      const { operation, capsule } = await this.ready(tx, operationId, 'accepted', 'absent', [
        definitions[this.type].accepted,
      ])
      const now = new Date()
      const [claimed] = await tx
        .update(operations)
        .set({ status: CapsuleOperationStatus.RUNNING, executionStartedAt: now, updatedAt: now })
        .where(
          and(
            eq(operations.id, operation.id),
            eq(operations.status, CapsuleOperationStatus.ACCEPTED),
            isNull(operations.providerMutationStartedAt),
          ),
        )
        .returning()
      if (!claimed) {
        throw new IncusError('Runtime operation claim conflicted with another transition.', 'CONFLICT', {
          operationId,
          operationType: this.type,
        })
      }
      return transition(claimed, capsule)
    })
  }

  /**
   * This fence guards the Incus start/stop call. Stop's preceding preview
   * withdrawal retains its own provider-intent accounting.
   */
  public async intent(operationId: string): Promise<void> {
    const operations = this.persistence.tables.capsuleOperations
    await this.persistence.db.transaction(async tx => {
      const { operation, capsule } = await this.ready(tx, operationId, 'running', 'absent', [
        definitions[this.type].accepted,
      ])
      if (this.type === CapsuleOperationType.STOP) {
        await this.previews!.assertWithdrawn(tx, operation.ownerId, capsule.id)
      }
      const now = new Date()
      const [updated] = await tx
        .update(operations)
        .set({ providerMutationStartedAt: now, updatedAt: now })
        .where(
          and(
            eq(operations.id, operation.id),
            eq(operations.status, CapsuleOperationStatus.RUNNING),
            isNull(operations.providerMutationStartedAt),
          ),
        )
        .returning({ id: operations.id })
      if (!updated) {
        throw new IncusError('Failed to record runtime provider intent.', 'CONFLICT', {
          operationId,
          operationType: this.type,
        })
      }
    })
  }

  /**
   * Start persists positive online observation before SSH enablement. The
   * operation remains running until its explicit executor finishes
   * coordination.
   */
  public async online(operationId: string, runtimeIp: string | null): Promise<CapsuleState> {
    if (this.type !== CapsuleOperationType.START) {
      throw new IncusError('Only start may persist intermediate online confirmation.', 'CONFLICT', {
        operationId,
        operationType: this.type,
      })
    }
    const capsules = this.persistence.tables.capsules
    return await this.persistence.db.transaction(async tx => {
      const { capsule } = await this.ready(tx, operationId, 'running', 'recorded', ['starting'])
      const [online] = await tx
        .update(capsules)
        .set({
          runtimeStatus: 'online',
          runtimeIp,
          runtimeErrorCode: null,
          runtimeErrorMessage: null,
          runtimeErrorDetails: null,
          runtimeErrorAt: null,
          updatedAt: new Date(),
        })
        .where(eq(capsules.id, capsule.id))
        .returning()
      return toCapsuleState(online)
    })
  }

  /**
   * Stop commits offline state and operation completion together, and releases
   * the capsule's GPUs. Start has already committed online state and completes
   * only its operation here.
   */
  public async complete(operationId: string): Promise<RuntimeTransition> {
    const definition = definitions[this.type]
    const stopping = this.type === CapsuleOperationType.STOP
    const { capsules, capsuleOperations } = this.persistence.tables
    return await this.persistence.db.transaction(async tx => {
      const scope = await this.ready(tx, operationId, 'running', 'recorded', [
        stopping ? definition.accepted : definition.successful,
      ])
      const now = new Date()
      let capsule = scope.capsule
      if (stopping) {
        const [offline] = await tx
          .update(capsules)
          .set({
            runtimeStatus: 'offline',
            runtimeIp: null,
            runtimeErrorCode: null,
            runtimeErrorMessage: null,
            runtimeErrorDetails: null,
            runtimeErrorAt: null,
            updatedAt: now,
          })
          .where(eq(capsules.id, capsule.id))
          .returning()
        capsule = offline
        await releaseGpus(tx, this.persistence.tables, capsule.id)
      }
      const [completed] = await tx
        .update(capsuleOperations)
        .set({ status: CapsuleOperationStatus.COMPLETED, completedAt: now, updatedAt: now })
        .where(
          and(
            eq(capsuleOperations.id, scope.operation.id),
            eq(capsuleOperations.status, CapsuleOperationStatus.RUNNING),
          ),
        )
        .returning()
      if (!completed) {
        throw new IncusError('Failed to complete the runtime operation.', 'CONFLICT', {
          operationId,
          operationType: this.type,
        })
      }
      return transition(completed, capsule)
    })
  }

  public async fail(input: RuntimeFailureInput): Promise<RuntimeTransition> {
    return await this.persistence.db.transaction(async tx => {
      const scope = await this.lock(tx, input.operationId)
      if (!isNonterminal(scope.operation.status)) {
        throw new IncusError('Runtime operation is already terminal.', 'CONFLICT', {
          operationId: scope.operation.id,
          operationType: this.type,
          operationStatus: scope.operation.status,
        })
      }
      return await this.persistFailure(tx, scope, input, 'live')
    })
  }

  public async classifyAbandoned(operationId: string): Promise<RuntimeTransition | null> {
    return await this.persistence.db.transaction(async tx => {
      const scope = await this.lock(tx, operationId)
      if (!isNonterminal(scope.operation.status)) {
        return null
      }
      return await this.persistFailure(
        tx,
        scope,
        {
          operationId,
          error: new IncusError('Runtime operation was abandoned by a previous Worker process.', 'API_ERROR', {
            operationId,
            operationType: this.type,
            policy: 'never_resume_runtime_operation_after_worker_restart',
          }),
          phase: 'startup_abandoned_operation_classification',
          disposition: 'pre_provider',
        },
        'abandoned',
      )
    })
  }

  private async persistFailure(
    tx: CapsuleTransaction<TDatabase>,
    scope: LockedRuntimeOperation,
    input: RuntimeFailureInput,
    origin: 'live' | 'abandoned',
  ): Promise<RuntimeTransition> {
    const { operation, capsule } = scope
    const { capsules, capsuleOperations } = this.persistence.tables
    const initial = definitions[this.type].initial
    const decision = classify(scope, this.type, input, origin)
    const details = createFailureDetails(input.error, {
      operationId: operation.id,
      operationType: this.type,
      capsuleId: operation.capsuleId,
      phase: input.phase,
      requestedDisposition: input.disposition,
      classification: decision.cleanupRequired ? 'runtime_cleanup_required' : 'runtime_failed',
      providerIntentRecorded: operation.providerMutationStartedAt !== null,
      runtimeObservationProvided: input.runtimeIp !== undefined,
      abandoned: origin === 'abandoned',
      reasons: decision.reasons,
    })
    const now = new Date()
    const [terminal] = await tx
      .update(capsuleOperations)
      .set({
        status: decision.cleanupRequired ? CapsuleOperationStatus.CLEANUP_REQUIRED : CapsuleOperationStatus.FAILED,
        failedAt: now,
        failureCode: failureCodeFromUnknown(input.error),
        failureMessage: failureMessageFromUnknown(
          input.error,
          decision.cleanupRequired
            ? 'Runtime operation requires manual cleanup and inspection.'
            : 'Runtime operation failed.',
        ),
        failureDetails: details === undefined ? null : toJsonObject(details, 'runtime failure details'),
        updatedAt: now,
      })
      .where(and(eq(capsuleOperations.id, operation.id), inArray(capsuleOperations.status, NONTERMINAL_STATUSES)))
      .returning()
    if (!terminal) {
      throw new IncusError('Failed to classify the runtime operation.', 'CONFLICT', {
        operationId: operation.id,
      })
    }
    const [updated] = await tx
      .update(capsules)
      .set(
        decision.cleanupRequired
          ? { lifecycleStatus: 'cleanup_required', runtimeStatus: null, runtimeIp: null, updatedAt: now }
          : {
              runtimeStatus: initial,
              runtimeIp: initial === 'online' ? (input.runtimeIp === undefined ? capsule.runtimeIp : input.runtimeIp) : null,
              updatedAt: now,
            },
      )
      .where(eq(capsules.id, capsule.id))
      .returning()
    if (!decision.cleanupRequired && initial === 'offline') {
      await releaseGpus(tx, this.persistence.tables, capsule.id)
    }
    return transition(terminal, updated)
  }

  private lock(tx: CapsuleTransaction<TDatabase>, operationId: string): Promise<LockedRuntimeOperation> {
    return lockOperation<TDatabase>(tx, this.persistence.tables, operationId, this.type)
  }

  private async ready(
    tx: CapsuleTransaction<TDatabase>,
    operationId: string,
    status: 'accepted' | 'running',
    intent: 'absent' | 'recorded',
    runtimeStatuses: readonly CapsuleRuntimeStatus[],
  ): Promise<LockedRuntimeOperation> {
    const scope = await this.lock(tx, operationId)
    const { operation, capsule } = scope
    const reasons = inspectOperation(operation)
    if (
      operation.status !== status ||
      (operation.providerMutationStartedAt !== null) !== (intent === 'recorded') ||
      !isActive(capsule) ||
      capsule.runtimeStatus === null ||
      !runtimeStatuses.includes(capsule.runtimeStatus) ||
      reasons.length > 0
    ) {
      throw new IncusError('Runtime operation is not eligible for this execution boundary.', 'CONFLICT', {
        operationId,
        operationType: this.type,
        operationStatus: operation.status,
        requiredStatus: status,
        runtimeStatus: capsule.runtimeStatus,
        requiredRuntimeStatuses: [...runtimeStatuses],
        providerIntentRecorded: operation.providerMutationStartedAt !== null,
        requiredProviderIntent: intent,
        reasons,
      })
    }
    return scope
  }

  /**
   * Replay is checked under the capsule lock before mutable eligibility, so an
   * identical concurrent request receives its receipt instead of a runtime
   * status conflict. Replay describes an existing operation, so current
   * eligibility is deliberately irrelevant to returning its receipt.
   */
  private async replay(
    tx: CapsuleTransaction<TDatabase>,
    input: AcceptRuntimeInput,
    capsule: RuntimeCapsuleRow,
  ): Promise<RuntimeAcceptance<TOperation> | null> {
    const operation = await this.lookup(tx, input)
    return operation && this.result(operation, capsule, false)
  }

  private async lookup(tx: CapsuleTransaction<TDatabase>, input: AcceptRuntimeInput): Promise<RuntimeOperationRow | null> {
    const operations = this.persistence.tables.capsuleOperations
    const [operation] = await tx
      .select()
      .from(operations)
      .where(and(eq(operations.ownerId, input.ownerId), eq(operations.idempotencyKey, input.idempotencyKey)))
      .limit(1)
    if (!operation) {
      return null
    }
    assertOperationReplayIdentity(
      {
        id: operation.id,
        type: operation.type,
        requestHash: operation.requestHash,
        actor: { type: operation.actorType, id: operation.actorId },
      },
      {
        operationType: this.type,
        actor: input.actor,
        requestHash: input.requestHash,
        requestDescription: `capsule ${this.type}`,
      },
    )
    if (operation.capsuleId !== input.capsuleId) {
      throw new IncusError('Runtime operation replay belongs to another capsule.', 'CONFLICT', {
        operationId: operation.id,
      })
    }
    return operation
  }

  private result(
    operation: RuntimeOperationRow,
    capsule: RuntimeCapsuleRow,
    newlyAccepted: boolean,
  ): RuntimeAcceptance<TOperation> {
    return {
      newlyAccepted,
      receipt: receipt(this.type, operation, !newlyAccepted),
      ...transition(operation, capsule),
    }
  }
}
