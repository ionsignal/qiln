import { CapsuleBlueprintRegistry, CapsuleNatsChannel, detailsFromUnknown } from '@qiln/core/server'
import { registerCapsuleChannelHandlers } from './channel'
import { OperationSupervisor, WorkerAuthority } from './coordination'
import { CaddyClient } from './caddy'
import { IncusClient } from './incus/client'
import { ProjectService } from './services/project'
import { RecipeCatalog } from './services/recipe/catalog'
import { SshAuthorizedKeysSyncService } from './services/ssh'
import { SeedCache, SeedProvider, SeedStore } from './services/seed'
import { composeCapsuleService, type CapsuleService } from './services/capsule'
import { validatePreviewConfig } from './services/capsule/routing/preview/config'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type { WorkerRuntimeOptions } from './types'
import type { CapsuleTables } from '@qiln/core/server'

const WORKER_LOG_PREFIX = '[QilnWorker]'
const CHANNEL_LOG_PREFIX = '[QilnWorker CapsuleChannel]'
const BLUEPRINT_LOG_PREFIX = '[QilnWorker Blueprints]'
const AUTHORITY_LOG_PREFIX = '[QilnWorker Authority]'
const SHUTDOWN_TIMEOUT_MS = 75_000

class WorkerRuntimeFailStopError extends Error {
  public readonly details?: Record<string, unknown>

  constructor(message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'WorkerRuntimeFailStopError'
    this.details = details
  }
}

/**
 * Standalone privileged Worker runtime.
 *
 * The runtime owns infrastructure connections, operation supervision, the
 * shared seed cache and its waiters, and the dedicated PostgreSQL
 * mutation-authority session. PostgreSQL remains authoritative for operation,
 * capsule and seed state.
 *
 * Only the members that command handlers consume are public.
 */
export class QilnWorkerRuntime<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  public readonly capsule: CapsuleService<TDatabase, TTables>
  public readonly channel: CapsuleNatsChannel
  public readonly blueprints: CapsuleBlueprintRegistry
  public readonly sshAuthorizedKeys: SshAuthorizedKeysSyncService<TDatabase, TTables>

  private readonly incus: IncusClient
  private readonly caddy: CaddyClient
  private readonly recipes: RecipeCatalog
  private readonly supervisor: OperationSupervisor
  private readonly authority: WorkerAuthority
  private readonly seedCache: SeedCache<TDatabase, TTables>
  private readonly blueprintDirectory: string
  private readonly onFatal: (error: Error) => void
  private booting: Promise<void> | null = null
  private stopping: Promise<void> | null = null
  private channelShutdown: Promise<void> | null = null
  private fatalError: WorkerRuntimeFailStopError | null = null

  constructor(options: WorkerRuntimeOptions<TDatabase, TTables>) {
    const { config, persistence } = options
    this.onFatal = options.onFatal
    validatePreviewConfig(config.routing)

    this.blueprintDirectory = config.catalog.blueprints
    this.recipes = new RecipeCatalog(config.catalog.recipes)
    this.supervisor = new OperationSupervisor()
    this.incus = new IncusClient(config.incus)
    this.caddy = new CaddyClient(config.caddy)
    const project = new ProjectService(this.incus)
    this.seedCache = new SeedCache(new SeedStore(persistence), new SeedProvider(this.incus))
    this.sshAuthorizedKeys = new SshAuthorizedKeysSyncService(persistence, this.incus, project)
    this.channel = new CapsuleNatsChannel(config.nats, {
      loggerPrefix: CHANNEL_LOG_PREFIX,
      onResponderFailure: error => {
        this.fail(new WorkerRuntimeFailStopError(error.message))
      },
    })
    this.blueprints = new CapsuleBlueprintRegistry({
      loggerPrefix: BLUEPRINT_LOG_PREFIX,
    })
    this.authority = new WorkerAuthority({
      connectionString: config.database.url,
      loggerPrefix: AUTHORITY_LOG_PREFIX,
      onFatalLoss: error => {
        this.fail(
          new WorkerRuntimeFailStopError('Worker PostgreSQL mutation authority was lost or became ambiguous.', {
            authorityError: detailsFromUnknown(error),
          }),
        )
      },
    })
    this.capsule = composeCapsuleService({
      project,
      persistence,
      incus: this.incus,
      caddy: this.caddy,
      caddyServer: config.caddy.server,
      channel: this.channel,
      blueprints: this.blueprints,
      recipes: this.recipes,
      seeds: this.seedCache,
      supervisor: this.supervisor,
      routing: config.routing,
      bindings: config.bindings,
    })
  }

  public async start(): Promise<void> {
    if (this.stopping || this.fatalError) {
      throw new Error(`${WORKER_LOG_PREFIX} Cannot start a disposed Worker runtime.`)
    }
    this.booting ??= this.boot()
    try {
      await this.booting
    } catch (error: unknown) {
      await this.stop()
      throw error
    }
  }

  public stop(): Promise<void> {
    this.stopping ??= this.drain()
    return this.stopping
  }

  /**
   * Startup is an ordered list of steps. A fail-stop surfaces before every
   * step, and a requested stop ends startup quietly, so no step needs its own
   * guard.
   */
  private async boot(): Promise<void> {
    const steps: Array<() => Promise<void>> = [
      async () => {
        await this.blueprints.load(this.blueprintDirectory)
        await this.recipes.verify(this.blueprints.list())
      },
      () => this.incus.init(),
      () => this.channel.start(),
      () => this.authority.acquire(),
      () => this.caddy.init(),
      () => this.capsule.classifyAbandonedOperationsAtStartup(),
      () => this.capsule.reconciliation.reconcile(),
      () => this.authority.verify(),
      async () => {
        registerCapsuleChannelHandlers(this)
        await this.channel.flush()
      },
      async () => {
        this.capsule.reconciliation.start()
        console.log(
          `${WORKER_LOG_PREFIX} Runtime started with mutation authority on PostgreSQL backend ${this.authority.recordedBackendPid}.`,
        )
      },
    ]
    for (const step of steps) {
      if (this.fatalError) {
        throw this.fatalError
      }
      if (this.stopping) {
        return
      }
      await step()
    }
  }

  /**
   * Runs the ordered teardown within one deadline. Any failure enters
   * fail-stop: authority is never released while accepted work may still run.
   */
  private async drain(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(
          new WorkerRuntimeFailStopError(
            'Worker shutdown exceeded its deadline. Normal authority release is prohibited.',
            { timeoutMs: SHUTDOWN_TIMEOUT_MS },
          ),
        )
      }, SHUTDOWN_TIMEOUT_MS)
    })
    try {
      await Promise.race([this.teardown(), deadline])
      console.log(`${WORKER_LOG_PREFIX} Runtime stopped.`)
    } catch (error: unknown) {
      const failure =
        error instanceof WorkerRuntimeFailStopError
          ? error
          : new WorkerRuntimeFailStopError('Worker shutdown failed. Normal authority release is prohibited.', {
              error: detailsFromUnknown(error),
            })
      this.fail(failure)
      throw failure
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Intake stops before scheduling closes, so no handler can accept work that
   * scheduling would refuse. Executors keep SSH synchronization, previews,
   * NATS, and providers until they settle. Authority is released last.
   */
  private async teardown(): Promise<void> {
    const intake = this.channel.stopCommands()
    const periodic = this.capsule.reconciliation.stop()
    await Promise.all([intake, periodic, this.booting?.catch(() => undefined)])
    this.closeScheduling()
    await this.supervisor.settled()
    await this.channel.stopSshAuthorizedKeysSync()
    await this.capsule.preview.stop()
    await this.closeChannel()
    this.incus.destroy()
    this.caddy.destroy()
    if (this.fatalError) {
      throw this.fatalError
    }
    await this.authority.release()
  }

  /**
   * Waiting creates are supervised executors. Release their waits before
   * joining the supervisor so they can classify their pre-provider failure
   * while persistence is still available. Builders already executing retain
   * the normal shutdown budget and are never cancelled or replayed here.
   */
  private closeScheduling(): void {
    this.supervisor.close()
    this.seedCache.stop()
  }

  private closeChannel(): Promise<void> {
    this.channelShutdown ??= this.channel.shutdown()
    return this.channelShutdown
  }

  /**
   * Existing promises cannot be cancelled, so the runtime closes intake and
   * provider access, keeps authority unreleased, and asks its owner to
   * terminate the process.
   */
  private fail(error: WorkerRuntimeFailStopError): void {
    if (this.fatalError) {
      return
    }
    this.fatalError = error
    try {
      this.closeScheduling()
      this.caddy.destroy()
      this.incus.destroy()
      void this.capsule.reconciliation.stop().catch(() => undefined)
      void this.closeChannel().catch(() => undefined)
      console.error(`${WORKER_LOG_PREFIX} FATAL: Worker entered fail-stop state. Process termination is required.`, {
        error: detailsFromUnknown(error),
        details: error.details,
        activeOperationIds: this.supervisor.activeOperationIds(),
        recordedBackendPid: this.authority.recordedBackendPid,
      })
    } finally {
      this.onFatal(error)
    }
  }
}
