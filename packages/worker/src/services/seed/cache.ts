import { IncusError } from '../../errors'
import { consumerSource, publishedSource } from './identity'
import { SeedWaiters } from './waiters'
import type { SeedProvider } from './provider'
import type { SeedStore } from './store'
import type { SeedBuild, SeedInstallation, SeedUse } from './types'
import type { CapsuleTables } from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'

/**
 * Coordinates publication and consumer availability inside supervised create
 * executors. It owns no scheduler, database connection or independent job.
 *
 * Executors use this cache exclusively. `store` stays public only for
 * participants that run inside their own transactions (acceptance evidence and
 * destroy planning).
 */
export class SeedCache<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  private readonly waiters = new SeedWaiters()

  constructor(
    public readonly store: SeedStore<TDatabase, TTables>,
    private readonly provider: SeedProvider,
  ) {}

  /**
   * Waiters retain their exact accepted attempt. PostgreSQL determines whether
   * a wakeup represents publication, failure or an unresolved builder.
   */
  public async resolve(use: SeedUse): Promise<SeedUse> {
    const { binding, build } = use
    if (binding.role === 'builder') {
      throw new IncusError('A seed builder cannot resolve a consumer source.', 'CONFLICT')
    }
    let resolved = use
    if (binding.role === 'waiter' && binding.sourcePin === null) {
      await this.waiters.wait(build.builderOperationId, () => this.store.status(build.id))
      resolved = await this.store.resolve(binding.operationId, build.id)
    }
    await this.verify(resolved)
    return resolved
  }

  public async verify(use: SeedUse): Promise<void> {
    consumerSource(use)
    await this.provider.verify(use.build)
  }

  /**
   * Runs the caller's installation against the accepted recipe bundle, then
   * records its confirmed outcome. A failed installation records nothing.
   */
  public async install(
    operationId: string,
    buildId: string,
    run: (installation: SeedInstallation) => Promise<string>,
  ): Promise<SeedBuild> {
    const installation = await this.store.installation(operationId, buildId)
    const installationOperationId = await run(installation)
    return await this.store.record(operationId, buildId, { kind: 'installed', installationOperationId })
  }

  /**
   * Publication becomes independent of the builder at the ready transaction.
   * The caller must not compensate the source while publication is uncertain.
   */
  public async publish(operationId: string, buildId: string, installedBuild: SeedBuild): Promise<void> {
    const origin = await this.store.source(operationId, buildId)
    const source = await this.provider.inspectSource(installedBuild, origin)
    const copying = await this.store.record(operationId, buildId, { kind: 'copy_intent', source })
    const volumeCreatedAt = await this.provider.copy(copying, origin)
    await this.store.record(operationId, buildId, { kind: 'copied', volumeCreatedAt })
    const snapshotting = await this.store.record(operationId, buildId, { kind: 'snapshot_intent' })
    const snapshot = await this.provider.snapshot(snapshotting)
    const published = await this.store.record(operationId, buildId, { kind: 'published', source: snapshot })
    publishedSource(published)
    this.waiters.notify(operationId)
  }

  /**
   * Personalization is capsule-specific and never changes the shared artifact.
   */
  public async personalize(operationId: string, buildId: string, phase: 'begin' | 'complete'): Promise<void> {
    await this.store.personalize(operationId, buildId, phase)
  }

  /**
   * A failed builder also wakes consumers. They must reload the bound attempt
   * and fail without provider mutation unless publication actually committed.
   */
  public notify(operationId: string): void {
    this.waiters.notify(operationId)
  }

  public stop(): void {
    this.waiters.stop()
  }
}
