import { and, eq, inArray } from 'drizzle-orm'
import {
  CapsuleOperationStatus,
  CapsuleOperationType,
  CapsuleResourceCleanupPolicy,
  CapsuleResourceStatus,
  CapsuleResourceType,
  type CapsulePersistence,
  type CapsuleTables,
  type CapsuleTransaction,
} from '@qiln/core/server'
import { IncusError } from '../../../../../errors'
import { createFailureDetails, failureCodeFromUnknown, failureMessageFromUnknown } from '../../../failures'
import { lockOperation, lockResources } from '../../../locks'
import { toJsonObject } from '../../../persistence/json'
import { createCapsuleCreateFailureContext } from '../execution/diagnostics'
import { CapsuleCreatePhase } from '../execution/phases'
import {
  classifyCapsuleCreateFailure,
  CapsuleCreateFailureDisposition,
  type CapsuleCreateFailureFacts,
} from '../policy/failure'
import { toCreateTerminalResult } from './result'
import type { CapsuleCreateInventoryPolicy } from '../policy/inventory'
import type { CapsuleCreateFailureInput, CapsuleCreateTerminalResult } from '../types'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'

const NONTERMINAL_CREATE_STATUSES = [CapsuleOperationStatus.ACCEPTED, CapsuleOperationStatus.RUNNING] as const

type OperationRow = CapsuleTables['capsuleOperations']['$inferSelect']
type CapsuleRow = CapsuleTables['capsules']['$inferSelect']
type ResourceRow = CapsuleTables['capsuleResources']['$inferSelect']

interface CapsuleCreateClassificationInput extends CapsuleCreateFailureInput {
  abandoned: boolean
}

function isNonterminal(status: OperationRow['status']): boolean {
  return status === CapsuleOperationStatus.ACCEPTED || status === CapsuleOperationStatus.RUNNING
}

/**
 * Owns ordinary failure, compensated failure, cleanup-required state, and
 * provider-free abandonment classification.
 *
 * Compensation remains an executor responsibility. This boundary never
 * discovers resources, calls Incus, retries a mutation, or resumes an abandoned
 * operation.
 */
export class CapsuleCreateClassification<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(
    private readonly persistence: CapsulePersistence<TDatabase, TTables>,
    private readonly inventory: CapsuleCreateInventoryPolicy,
  ) {}

  public async fail(input: CapsuleCreateFailureInput): Promise<CapsuleCreateTerminalResult> {
    return await this.persistence.db.transaction(async tx => {
      const locked = await lockOperation<TDatabase>(
        tx,
        this.persistence.tables,
        input.operationId,
        CapsuleOperationType.CREATE,
      )
      if (!isNonterminal(locked.operation.status)) {
        throw new IncusError('Capsule create operation is already terminal.', 'CONFLICT', {
          operationId: locked.operation.id,
          operationStatus: locked.operation.status,
        })
      }
      return await this.classify(tx, locked, {
        ...input,
        abandoned: false,
      })
    })
  }

  /**
   * Classifies a nonterminal create left by an earlier Worker using the same
   * locked durable proof as live failures.
   *
   * No same-process compensation evidence survives restart. Recorded provider
   * intent therefore prevents an ordinary failed outcome.
   */
  public async classifyAbandoned(operationId: string): Promise<CapsuleCreateTerminalResult | null> {
    return await this.persistence.db.transaction(async tx => {
      const locked = await lockOperation<TDatabase>(
        tx,
        this.persistence.tables,
        operationId,
        CapsuleOperationType.CREATE,
      )
      if (!isNonterminal(locked.operation.status)) {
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
  ): Promise<CapsuleCreateTerminalResult> {
    const { operation, capsule } = locked
    const resources = await lockResources<TDatabase>(tx, this.persistence.tables, capsule.id)
    const contradictions: string[] = []
    if (capsule.lifecycleStatus !== 'provisioning') {
      contradictions.push('capsule_not_provisioning')
    }
    if (
      operation.completedAt !== null ||
      operation.failedAt !== null ||
      operation.failureCode !== null ||
      operation.failureMessage !== null ||
      operation.failureDetails !== null
    ) {
      contradictions.push('nonterminal_operation_contains_terminal_evidence')
    }
    if (
      (operation.status === CapsuleOperationStatus.ACCEPTED && operation.executionStartedAt !== null) ||
      (operation.status === CapsuleOperationStatus.RUNNING && operation.executionStartedAt === null)
    ) {
      contradictions.push('operation_execution_timestamp_mismatch')
    }
    const providerIntentRecorded = operation.providerMutationStartedAt !== null
    if (input.providerIntentConfirmed && !providerIntentRecorded) {
      contradictions.push('confirmed_provider_intent_missing_from_ledger')
    }
    if (providerIntentRecorded && operation.status !== CapsuleOperationStatus.RUNNING) {
      contradictions.push('provider_intent_without_running_operation')
    }
    const inventory = this.inventory.inspect(operation.id, capsule, resources)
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
      consistent: contradictions.length === 0,
      providerIntentRecorded,
      providerOwnershipUncertain: input.providerOwnershipUncertain,
      completionAttempted: input.completionAttempted || input.phase === CapsuleCreatePhase.COMPLETE_CREATE,
      inventory: inventory.kind === 'complete' ? (inventory.untouched ? 'untouched' : 'changed') : inventory.kind,
      compensationProven,
    }
    const disposition = classifyCapsuleCreateFailure(facts)
    const phase = input.abandoned
      ? CapsuleCreatePhase.CLASSIFY_ABANDONED
      : disposition === CapsuleCreateFailureDisposition.PRE_PROVIDER
        ? CapsuleCreatePhase.FAIL_BEFORE_PROVIDER_MUTATION
        : disposition === CapsuleCreateFailureDisposition.COMPENSATED
          ? CapsuleCreatePhase.FAIL_AFTER_SUCCESSFUL_COMPENSATION
          : CapsuleCreatePhase.MARK_CLEANUP_REQUIRED
    const context = createCapsuleCreateFailureContext({
      identity: {
        operationId: operation.id,
        capsuleId: capsule.id,
      },
      phase,
      ...(input.abandoned ? {} : { failedPhase: input.phase }),
      disposition,
      facts,
      compensation: input.compensation,
      contradictions: [...contradictions, ...compensationContradictions],
    })
    return await this.persist(tx, { operation, capsule, disposition, error: input.error, context })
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
  ): Promise<CapsuleCreateTerminalResult> {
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
          inArray(capsuleOperations.status, NONTERMINAL_CREATE_STATUSES),
        ),
      )
      .returning()
    // Runtime state exists only for active capsules, so a contradictory
    // non-provisioning capsule is fenced with its runtime cleared as well.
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
    return toCreateTerminalResult(classifiedOperation, classifiedCapsule)
  }
}
