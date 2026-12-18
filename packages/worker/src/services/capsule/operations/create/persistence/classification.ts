import { and, eq, inArray } from 'drizzle-orm'
import { ZodError } from 'zod'
import {
  CapsuleOperationNonterminalStatusValues,
  CapsuleOperationStatus,
  CapsuleOperationType,
  CapsuleResourceCleanupPolicy,
  CapsuleResourceStatus,
  CapsuleResourceType,
  GlobalError,
  inspectOperationLedger,
  isNonterminalOperationStatus,
  type CapsulePersistence,
  type CapsuleTables,
  type CapsuleTransaction,
} from '@qiln/core/server'
import { IncusError } from '../../../../../errors'
import { createFailureDetails, failureCodeFromUnknown, failureMessageFromUnknown } from '../../../failures'
import { lockOperation, lockResources } from '../../../locks'
import { toJsonObject } from '../../../persistence/json'
import { toOperationOutcome, type CapsuleOperationOutcome } from '../../shared'
import { createCapsuleCreateFailureContext } from '../execution/diagnostics'
import { CapsuleCreatePhase } from '../execution/phases'
import {
  classifyCapsuleCreateFailure,
  CapsuleCreateFailureDisposition,
  type CapsuleCreateFailureFacts,
} from '../policy/failure'
import type { CapsuleCreateEvidence } from './evidence'
import type { CapsuleCreateInventoryPolicy } from '../policy/inventory'
import type { CapsuleCreateExecutionInput, CapsuleCreateFailureInput } from '../types'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'

type OperationRow = CapsuleTables['capsuleOperations']['$inferSelect']
type CapsuleRow = CapsuleTables['capsules']['$inferSelect']
type ResourceRow = CapsuleTables['capsuleResources']['$inferSelect']

interface CapsuleCreateClassificationInput extends CapsuleCreateFailureInput {
  abandoned: boolean
}

const FAILURE_PHASES = {
  [CapsuleCreateFailureDisposition.PRE_PROVIDER]: CapsuleCreatePhase.FAIL_BEFORE_PROVIDER_MUTATION,
  [CapsuleCreateFailureDisposition.COMPENSATED]: CapsuleCreatePhase.FAIL_AFTER_SUCCESSFUL_COMPENSATION,
  [CapsuleCreateFailureDisposition.CLEANUP_REQUIRED]: CapsuleCreatePhase.MARK_CLEANUP_REQUIRED,
} as const satisfies Record<CapsuleCreateFailureDisposition, CapsuleCreatePhase>

/**
 * Owns ordinary failure, compensated failure, cleanup-required state, and
 * provider-free abandonment classification.
 *
 * A builder's unresolved publication and its capsule are classified in the
 * same transaction. Published artifacts remain independent. Waiting consumers
 * never change the outcome of their builder.
 */
export class CapsuleCreateClassification<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(
    private readonly persistence: CapsulePersistence<TDatabase, TTables>,
    private readonly inventory: CapsuleCreateInventoryPolicy,
    private readonly evidence: CapsuleCreateEvidence<TDatabase, TTables>,
  ) {}

  public async fail(input: CapsuleCreateFailureInput): Promise<CapsuleOperationOutcome | null> {
    return await this.persistence.db.transaction(async tx => {
      const locked = await lockOperation<TDatabase>(
        tx,
        this.persistence.tables,
        input.operationId,
        CapsuleOperationType.CREATE,
      )
      if (!isNonterminalOperationStatus(locked.operation.status)) {
        return null
      }
      return await this.classify(tx, locked, {
        ...input,
        abandoned: false,
      })
    })
  }

  /**
   * No same-process compensation evidence survives restart. Recorded provider
   * intent therefore prevents an ordinary failed outcome.
   */
  public async classifyAbandoned(operationId: string): Promise<CapsuleOperationOutcome | null> {
    return await this.persistence.db.transaction(async tx => {
      const locked = await lockOperation<TDatabase>(
        tx,
        this.persistence.tables,
        operationId,
        CapsuleOperationType.CREATE,
      )
      if (!isNonterminalOperationStatus(locked.operation.status)) {
        return null
      }
      return await this.classify(tx, locked, {
        operationId,
        error: new IncusError('Capsule create operation was abandoned by a previous Worker process.', 'API_ERROR', {
          operationId,
          providerMutationStartedAt: locked.operation.providerMutationStartedAt,
          policy: 'no_provider_mutation_after_restart',
        }),
        phase: CapsuleCreatePhase.CLASSIFY_ABANDONED,
        providerIntentConfirmed: false,
        providerOwnershipUncertain: locked.operation.providerMutationStartedAt !== null,
        publicationUncertain: false,
        completionAttempted: false,
        compensation: null,
        abandoned: true,
      })
    })
  }

  private async classify(
    tx: CapsuleTransaction<TDatabase>,
    locked: { operation: OperationRow; capsule: CapsuleRow },
    input: CapsuleCreateClassificationInput,
  ): Promise<CapsuleOperationOutcome> {
    const { operation, capsule } = locked
    const providerIntentRecorded = operation.providerMutationStartedAt !== null
    const contradictions = inspectOperationLedger(operation)
    if (capsule.lifecycleStatus !== 'provisioning') {
      contradictions.push('capsule_not_provisioning')
    }
    if (input.providerIntentConfirmed && !providerIntentRecorded) {
      contradictions.push('confirmed_provider_intent_missing_from_ledger')
    }
    const execution = await this.readEvidence(tx, operation, capsule, contradictions)
    const resources = await lockResources<TDatabase>(tx, this.persistence.tables, capsule.id)
    const inventory = execution
      ? this.inventory.inspect(execution, capsule, resources)
      : { kind: 'inconsistent' as const, untouched: false, contradictions: [] }
    contradictions.push(...inventory.contradictions)
    if (providerIntentRecorded && inventory.kind !== 'complete') {
      contradictions.push('provider_intent_without_complete_inventory')
    }
    if (!providerIntentRecorded && inventory.kind === 'complete' && !inventory.untouched) {
      contradictions.push('resource_execution_evidence_before_provider_intent')
    }
    if (!providerIntentRecorded && input.compensation !== null) {
      contradictions.push('compensation_reported_without_provider_intent')
    }
    const seed = this.seedFacts(execution)
    if (!providerIntentRecorded && seed.executed) {
      contradictions.push('seed_execution_before_provider_intent')
    }

    /**
     * A provisioning failure legitimately leaves a partial resource inventory.
     * Classification proves its recorded outcomes, not completion of the full
     * plan. Retained and external resources are not deletion obligations.
     */
    const compensationContradictions = providerIntentRecorded ? this.inspectCompensationLedger(resources) : []
    const compensationProven =
      !input.abandoned &&
      input.compensation !== null &&
      input.compensation.fullyCompensated &&
      input.compensation.failures.length === 0 &&
      inventory.kind === 'complete' &&
      compensationContradictions.length === 0
    const facts: CapsuleCreateFailureFacts = {
      compensationProven,
      publicationUncertain: input.publicationUncertain || seed.publicationUncertain,
      providerIntentRecorded,
      consistent: contradictions.length === 0,
      providerOwnershipUncertain: input.providerOwnershipUncertain,
      completionAttempted: input.completionAttempted || input.phase === CapsuleCreatePhase.COMPLETE_CREATE,
      inventory: inventory.kind === 'complete' ? (inventory.untouched ? 'untouched' : 'changed') : inventory.kind,
    }
    const disposition = classifyCapsuleCreateFailure(facts)
    const context = createCapsuleCreateFailureContext({
      identity: {
        operationId: operation.id,
        capsuleId: capsule.id,
      },
      phase: input.abandoned ? CapsuleCreatePhase.CLASSIFY_ABANDONED : FAILURE_PHASES[disposition],
      ...(input.abandoned ? {} : { failedPhase: input.phase }),
      disposition,
      facts,
      compensation: input.compensation,
      contradictions: [...contradictions, ...compensationContradictions],
    })
    if (seed.builder || execution === null) {
      await this.evidence.seeds.failBuilder(tx, {
        operationId: operation.id,
        phase: input.phase,
        safe: disposition !== CapsuleCreateFailureDisposition.CLEANUP_REQUIRED,
        abandoned: input.abandoned,
        error: input.error,
      })
    }
    return await this.persist(tx, { operation, capsule, disposition, error: input.error, context })
  }

  /**
   * Unreadable creation evidence is itself a contradiction, not an error: the
   * failure must still be classified, conservatively.
   */
  private async readEvidence(
    tx: CapsuleTransaction<TDatabase>,
    operation: OperationRow,
    capsule: CapsuleRow,
    contradictions: string[],
  ): Promise<CapsuleCreateExecutionInput | null> {
    try {
      return await this.evidence.read(tx, operation, capsule, 'failure')
    } catch (error: unknown) {
      if (!(error instanceof IncusError) && !(error instanceof GlobalError) && !(error instanceof ZodError)) {
        throw error
      }
      contradictions.push('invalid_creation_evidence')
      return null
    }
  }

  private seedFacts(execution: CapsuleCreateExecutionInput | null) {
    const seed = execution?.seed
    const builder = seed?.binding.role === 'builder' ? seed.build : null
    return {
      builder,
      publicationUncertain: builder !== null && builder.copyIntentAt !== null && builder.status !== 'ready',
      executed:
        (builder !== null && (builder.installedAt !== null || builder.copyIntentAt !== null)) ||
        seed?.binding.personalizationIntentAt != null,
    }
  }

  /**
   * Ordinary compensated failure requires terminal cleanup evidence from the
   * locked ledger, not only the compensator's success flag. Attribution is
   * already proven by inventory inspection.
   *
   * Planned resources have no recorded create intent. Creating, created,
   * deleting, and error states on direct resources cannot prove cleanup.
   */
  private inspectCompensationLedger(resources: readonly ResourceRow[]): string[] {
    const contradictions: string[] = []
    for (const resource of resources) {
      if (resource.failureCode !== null || resource.failureMessage !== null || resource.failureDetails !== null) {
        contradictions.push(`resource_failure_evidence_remaining:${resource.id}`)
      }
      switch (resource.resourceType) {
        case CapsuleResourceType.INCUS_PROJECT:
          if (
            resource.cleanupPolicy !== CapsuleResourceCleanupPolicy.RETAIN ||
            (resource.status !== CapsuleResourceStatus.PLANNED && resource.status !== CapsuleResourceStatus.ADOPTED)
          ) {
            contradictions.push(`retained_project_outcome_unproven:${resource.id}`)
          }
          break
        case CapsuleResourceType.BIND_MOUNT:
          if (
            resource.cleanupPolicy !== CapsuleResourceCleanupPolicy.EXTERNAL ||
            (resource.status !== CapsuleResourceStatus.PLANNED && resource.status !== CapsuleResourceStatus.ADOPTED)
          ) {
            contradictions.push(`external_mount_outcome_unproven:${resource.id}`)
          }
          break
        case CapsuleResourceType.INCUS_INSTANCE:
        case CapsuleResourceType.ZFS_VOLUME:
          if (
            resource.cleanupPolicy !== CapsuleResourceCleanupPolicy.DELETE_WITH_CAPSULE ||
            (resource.status !== CapsuleResourceStatus.PLANNED &&
              resource.status !== CapsuleResourceStatus.DELETED &&
              resource.status !== CapsuleResourceStatus.MISSING)
          ) {
            contradictions.push(`direct_resource_cleanup_unproven:${resource.id}`)
          }
          break
        case CapsuleResourceType.PROVISIONING_FILE:
          if (
            resource.cleanupPolicy !== CapsuleResourceCleanupPolicy.DELETE_WITH_CAPSULE ||
            (resource.status !== CapsuleResourceStatus.PLANNED && resource.status !== CapsuleResourceStatus.DELETED)
          ) {
            contradictions.push(`derived_resource_cleanup_unproven:${resource.id}`)
          }
          break
      }
    }
    return contradictions
  }

  /**
   * Persists exactly one selected classification. Database failures propagate;
   * they do not trigger another speculative terminalization attempt.
   */
  private async persist(
    tx: CapsuleTransaction<TDatabase>,
    input: {
      operation: OperationRow
      capsule: CapsuleRow
      disposition: CapsuleCreateFailureDisposition
      error: unknown
      context: Record<string, unknown>
    },
  ): Promise<CapsuleOperationOutcome> {
    const { operation, capsule, disposition, error, context } = input
    const cleanupRequired = disposition === CapsuleCreateFailureDisposition.CLEANUP_REQUIRED
    const { capsuleOperations, capsules } = this.persistence.tables
    const details = createFailureDetails(error, context)
    const now = new Date()
    const [classifiedOperation] = await tx
      .update(capsuleOperations)
      .set({
        status: cleanupRequired ? CapsuleOperationStatus.CLEANUP_REQUIRED : CapsuleOperationStatus.FAILED,
        failedAt: now,
        failureCode: failureCodeFromUnknown(error),
        failureMessage: failureMessageFromUnknown(
          error,
          cleanupRequired ? 'Capsule creation requires manual cleanup.' : 'Capsule creation failed.',
        ),
        failureDetails:
          details === undefined ? null : toJsonObject(details, 'capsule create failure classification details'),
        updatedAt: now,
      })
      .where(
        and(
          eq(capsuleOperations.id, operation.id),
          eq(capsuleOperations.type, CapsuleOperationType.CREATE),
          inArray(capsuleOperations.status, CapsuleOperationNonterminalStatusValues),
        ),
      )
      .returning()
    const [classifiedCapsule] = await tx
      .update(capsules)
      .set({
        lifecycleStatus: cleanupRequired ? 'cleanup_required' : 'creation_failed',
        runtimeStatus: null,
        runtimeIp: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(capsules.id, capsule.id),
          eq(capsules.ownerId, operation.ownerId),
          eq(capsules.lifecycleStatus, capsule.lifecycleStatus),
        ),
      )
      .returning()
    if (!classifiedOperation || !classifiedCapsule) {
      throw new IncusError('Failed to atomically classify capsule creation failure.', 'CONFLICT', {
        operationId: operation.id,
        disposition,
      })
    }
    return toOperationOutcome(classifiedOperation, classifiedCapsule)
  }
}
