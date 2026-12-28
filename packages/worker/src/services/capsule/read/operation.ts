import {
  parseSeedRecipeManifest,
  toNullableIsoTimestamp,
  toOperationSummary,
  type CapsuleOperationDetail,
  type CapsuleOperationPage,
  type CapsuleOperationStepSummary,
  type CapsuleSeedProgress,
  type CapsuleTables,
  type SeedBuildStatus,
} from '@qiln/core/server'
import { recipeSteps, type RecipeStep } from '../../recipe/steps'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type { CapsuleReadStore } from './store'
import type { OperationPageRequest, StepRow } from './types'

function toStep(step: StepRow): CapsuleOperationStepSummary {
  return {
    key: step.stepKey,
    status: step.status,
    startedAt: toNullableIsoTimestamp(step.startedAt, 'startedAt'),
    completedAt: toNullableIsoTimestamp(step.completedAt, 'completedAt'),
    failedAt: toNullableIsoTimestamp(step.failedAt, 'failedAt'),
  }
}

/**
 * Orders recorded steps by the accepted recipe and adds the phases still to
 * come. A failed installation has no upcoming phases.
 */
function toPhases(
  plan: readonly RecipeStep[],
  recorded: readonly StepRow[],
  status: SeedBuildStatus,
): CapsuleSeedProgress['phases'] {
  const rows = new Map(recorded.map(step => [step.stepKey, step]))
  const failed =
    status === 'failed' || status === 'cleanup_required' || recorded.some(step => step.status === 'failed')
  return plan.flatMap(({ key, source }) => {
    const step = rows.get(key)
    if (!step && failed) {
      return []
    }
    const summary = toStep(
      step ?? { stepKey: key, status: 'pending', startedAt: null, completedAt: null, failedAt: null },
    )
    return [{ ...summary, source: source?.name ?? null }]
  })
}

/**
 * Projects the durable operation ledger from one consistent read snapshot.
 *
 * The operation status is authoritative. Step rows are inspection records, so
 * a terminal operation may show a step that never finished. Step diagnostics
 * remain server-side; the operation failure explains the outcome.
 */
export class CapsuleOperationReadService<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(private readonly store: CapsuleReadStore<TDatabase, TTables>) {}

  public async list(ownerId: string, page: OperationPageRequest): Promise<CapsuleOperationPage> {
    return await this.store.read(async tx => {
      const { operations, nextCursor } = await this.store.history(tx, ownerId, page)
      return {
        operations: operations.map(operation => toOperationSummary(operation)),
        nextCursor,
      }
    })
  }

  /**
   * A waiter observes its builder only through its own seed binding, limited to
   * installation phases. A cache hit never shows historical phases.
   */
  public async detail(ownerId: string, operationId: string): Promise<CapsuleOperationDetail> {
    return await this.store.read(async tx => {
      const { operation, isFork, seed } = await this.store.operation(tx, ownerId, operationId)
      const steps = await this.store.steps(tx, operation.id)
      const plan = seed && seed.role !== 'hit' ? recipeSteps(parseSeedRecipeManifest(seed.manifest)) : []
      const keys = new Set<string>(plan.map(step => step.key))
      const recorded = seed && keys.size > 0 ? await this.store.steps(tx, seed.builderOperationId, [...keys]) : []
      return {
        ...toOperationSummary(operation),
        observedAt: new Date().toISOString(),
        steps: steps.filter(step => !keys.has(step.stepKey)).map(toStep),
        isFork,
        seedProgress: seed && {
          role: seed.role,
          status: seed.status,
          phases: toPhases(plan, recorded, seed.status),
        },
      }
    })
  }
}
