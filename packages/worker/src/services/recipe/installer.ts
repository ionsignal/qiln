import { performance } from 'node:perf_hooks'
import { IncusError } from '../../errors'
import { isObservedTerminalProviderFailure } from '../../incus/client/transport/response'
import { checkoutScript } from './checkout'
import { checkoutSteps, RecipeStepKey } from './steps'
import type { CapsuleOperationFailureCode, SeedInstallationPolicy, SeedRecipeFiles } from '@qiln/core/server'
import type { IncusClient, IncusExecResult } from '../../incus/client'
import type { InstanceCreateInput } from '../capsule/resource/types'
import type { SeedInstallation } from '../seed'

type ProjectClients = ReturnType<IncusClient['project']>

const STAGING_DIRECTORY = '/var/lib/qiln'
const RECIPE_DIRECTORY = `${STAGING_DIRECTORY}/recipe`
const CHECKOUT_PATH = `${STAGING_DIRECTORY}/checkout.sh`
const READINESS_TIMEOUT_MS = 10 * 60_000
const SHUTDOWN_TIMEOUT_SECONDS = 90
const READY_EXIT_CODES = [0, 2] as const

export interface RecipeInstallInput {
  namespace: string
  instance: InstanceCreateInput
  installation: SeedInstallation
}

/**
 * Uncertainty the capsule executor must respect before compensating.
 */
export interface RecipeInstallState {
  providerOwnershipUncertain: boolean
  runtimeUncertain: boolean
}

/**
 * Runs one phase inside the caller's durable step accounting.
 */
export type RecipeStepRecorder = <TResult>(key: RecipeStepKey, action: () => Promise<TResult>) => Promise<TResult>

/**
 * `outcome` describes the last dispatched start or command. It is `unknown`
 * from dispatch until a terminal result is observed.
 */
interface Guest {
  instances: ProjectClients['instances']
  name: string
  policy: SeedInstallationPolicy
  outcome: 'settled' | 'rejected' | 'unknown'
}

interface GuestCommand {
  phase: RecipeStepKey
  command: string[]
  environment?: Record<string, string>
  timeoutMs: number
  accepted?: readonly number[]
  reason?: CapsuleOperationFailureCode
}

/**
 * A confirmed failure with no outstanding guest work. Its details are safe to
 * persist as they are.
 */
class GuestFailure extends IncusError {
  constructor(message: string, details: Record<string, unknown>, reason?: CapsuleOperationFailureCode) {
    super(
      message,
      'API_ERROR',
      { ...details, terminalProviderStateObserved: true, uncertainProviderOutcome: false },
      reason,
    )
  }
}

/**
 * Keep installation diagnostics useful without persisting arbitrary provider
 * messages, command arguments, recipe contents or environment values.
 */
function phaseError(error: unknown, phase: RecipeStepKey, outcome: Guest['outcome']): IncusError {
  if (error instanceof GuestFailure) {
    return error
  }
  return new IncusError(`Seed installation failed during '${phase}'.`, 'TRANSPORT_ERROR', {
    phase,
    providerCode: error instanceof IncusError ? error.code : 'UNKNOWN',
    uncertainProviderOutcome: outcome === 'unknown',
    terminalProviderStateObserved: outcome !== 'unknown',
  })
}

/**
 * Installs one accepted recipe into a minimal provisioning capsule.
 *
 * Only the application volume is attached. The instance has no inherited
 * profiles, Blueprint configuration, personalized files, shared directories
 * or accelerator devices.
 *
 * Runtime uncertainty persists unless the capsule is positively observed
 * stopped after a known outcome. An unsettled guest command cannot be made
 * safe merely by observing the capsule stopped later.
 */
export class RecipeInstaller {
  constructor(private readonly incus: IncusClient) {}

  /**
   * Returns the provider operation of the successful application installation.
   *
   * Every boot attempt reaches shutdown, even when a phase or its accounting
   * fails, and shutdown is attempted exactly once.
   */
  public async install(
    { namespace, instance, installation }: RecipeInstallInput,
    state: RecipeInstallState,
    record: RecipeStepRecorder,
  ): Promise<string> {
    const { build, bundle } = installation
    const project = this.incus.project(namespace)
    const { instanceName, config, devices } = instance
    await record(RecipeStepKey.STAGE, async () => {
      try {
        await project.instances.verifyOffline(instanceName, { config, devices })
        await this.incus.images.verify(instance.rootfsImagePin, build.identity.architecture)
        await this.stage(project, instanceName, bundle.files)
      } catch (error: unknown) {
        if (!isObservedTerminalProviderFailure(error)) {
          state.providerOwnershipUncertain = true
        }
        throw error
      }
    })
    const guest: Guest = {
      instances: project.instances,
      name: instanceName,
      policy: build.identity.installation,
      outcome: 'settled',
    }
    const step: RecipeStepRecorder = (key, action) =>
      record(key, async () => {
        try {
          return await action()
        } catch (error: unknown) {
          throw phaseError(error, key, guest.outcome)
        }
      })
    state.runtimeUncertain = true
    const [execution] = await Promise.allSettled([this.run(guest, installation, step)])
    let stopping: Promise<boolean> | undefined
    const stop = () => (stopping ??= this.stop(guest))
    const [shutdown] = await Promise.allSettled([step(RecipeStepKey.SHUTDOWN, stop)])
    let alreadyStopped: boolean
    try {
      alreadyStopped = await stop()
    } catch (error: unknown) {
      throw new IncusError('Recipe provisioning did not establish safe shutdown.', 'TRANSPORT_ERROR', {
        buildId: build.id,
        phase: RecipeStepKey.SHUTDOWN,
        installationOperationId: execution.status === 'fulfilled' ? execution.value : null,
        installationFailure:
          execution.status === 'rejected' && execution.reason instanceof IncusError ? execution.reason.details : null,
        shutdownCode: error instanceof IncusError ? error.code : 'UNKNOWN',
        uncertainProviderOutcome: true,
        terminalProviderStateObserved: false,
      })
    }
    if (execution.status === 'rejected') {
      state.runtimeUncertain = guest.outcome === 'unknown' || (guest.outcome === 'rejected' && !alreadyStopped)
      throw execution.reason
    }
    await project.instances.verifyOffline(instanceName, { config, devices })
    state.runtimeUncertain = false
    if (shutdown.status === 'rejected') {
      throw shutdown.reason
    }
    return execution.value
  }

  /**
   * Repositories and the application share one execution budget, measured from
   * guest readiness. An exhausted budget dispatches nothing further.
   */
  private async run(guest: Guest, { build, bundle }: SeedInstallation, step: RecipeStepRecorder): Promise<string> {
    const { manifest, digest } = bundle
    const { mountPath } = build.identity
    await step(RecipeStepKey.BOOT, () => this.boot(guest))
    await step(RecipeStepKey.READINESS, () =>
      this.exec(guest, {
        phase: RecipeStepKey.READINESS,
        command: ['/usr/bin/cloud-init', 'status', '--wait'],
        timeoutMs: READINESS_TIMEOUT_MS,
        accepted: READY_EXIT_CODES,
      }),
    )
    const deadline = performance.now() + manifest.timeout_seconds * 1000
    const execute = async (phase: RecipeStepKey, command: string[], environment?: Record<string, string>) => {
      const reason = 'RECIPE_INSTALLATION_FAILED'
      const timeoutMs = Math.floor(deadline - performance.now())
      if (timeoutMs < 1) {
        throw new GuestFailure('The recipe exhausted its execution budget.', { phase }, reason)
      }
      return await this.exec(guest, { phase, command, environment, timeoutMs, reason })
    }
    for (const { key, source } of checkoutSteps(manifest)) {
      await step(key, () =>
        execute(key, [
          '/bin/bash',
          CHECKOUT_PATH,
          mountPath,
          source.repository,
          source.commit,
          source.destination,
        ]),
      )
    }
    const installed = await step(RecipeStepKey.INSTALL, () =>
      execute(RecipeStepKey.INSTALL, ['/bin/bash', `${RECIPE_DIRECTORY}/install.sh`], {
        QILN_RECIPE_DIR: RECIPE_DIRECTORY,
        QILN_RECIPE_DIGEST: digest,
        QILN_APP_DIR: mountPath,
        QILN_UV_VERSION: manifest.uv.version,
        QILN_UV_SHA256: manifest.uv.sha256,
      }),
    )
    return installed.operationId
  }

  private async stage(project: ProjectClients, instanceName: string, files: SeedRecipeFiles): Promise<void> {
    for (const path of [STAGING_DIRECTORY, RECIPE_DIRECTORY]) {
      await project.files.write(instanceName, path, '', { uid: 0, gid: 0, mode: '0755', type: 'directory' })
    }
    const recipe = Object.entries(files).map(([name, content]) => [`${RECIPE_DIRECTORY}/${name}`, content] as const)
    for (const [path, content] of [[CHECKOUT_PATH, checkoutScript] as const, ...recipe]) {
      await project.files.write(instanceName, path, content, {
        uid: 0,
        gid: 0,
        mode: path.endsWith('.sh') ? '0755' : '0644',
        type: 'file',
        write: 'overwrite',
      })
    }
  }

  private async boot(guest: Guest): Promise<void> {
    guest.outcome = 'unknown'
    try {
      await guest.instances.start(guest.name)
    } catch (error: unknown) {
      if (isObservedTerminalProviderFailure(error)) {
        guest.outcome = 'rejected'
      }
      throw error
    }
    const { data } = await guest.instances.state(guest.name)
    if (data.status !== 'Running') {
      throw new IncusError('Recipe boot did not produce a running capsule.', 'CONFLICT')
    }
    guest.outcome = 'settled'
  }

  /**
   * Incus merges instance environment variables with exec's environment.
   * Explicitly clear that inherited environment before running reviewed code.
   * A rejected exit carries `reason` when the phase has a public outcome.
   */
  private async exec(guest: Guest, options: GuestCommand): Promise<IncusExecResult> {
    const { policy } = guest
    const { phase, command, timeoutMs, accepted = [0], reason } = options
    const environment = {
      HOME: policy.home,
      PATH: policy.path,
      LANG: 'C.UTF-8',
      ...options.environment,
    }
    guest.outcome = 'unknown'
    const result = await guest.instances.exec(guest.name, {
      command: [
        '/usr/bin/env',
        '-i',
        ...Object.entries(environment).map(([key, value]) => `${key}=${value}`),
        ...command,
      ],
      user: policy.user,
      group: policy.group,
      cwd: policy.home,
      environment: {},
      timeoutMs,
    })
    guest.outcome = 'settled'
    if (!accepted.includes(result.exitCode)) {
      throw new GuestFailure(
        `Recipe phase '${phase}' failed with exit code ${result.exitCode}.`,
        { phase, operationId: result.operationId, exitCode: result.exitCode },
        reason,
      )
    }
    return result
  }

  /**
   * Resolves true when the guest was already stopped. Shutting down a running
   * guest cannot reconcile a contradictory start result.
   */
  private async stop({ instances, name }: Guest): Promise<boolean> {
    const { data } = await instances.state(name)
    if (data.status === 'Stopped') {
      return true
    }
    if (data.status !== 'Running') {
      throw new IncusError('Recipe shutdown encountered an unsupported runtime state.', 'CONFLICT', {
        instanceName: name,
        providerStatus: data.status,
      })
    }
    await instances.shutdown(name, SHUTDOWN_TIMEOUT_SECONDS)
    const stopped = await instances.state(name)
    if (stopped.data.status !== 'Stopped') {
      throw new IncusError('Capsule did not stop after recipe installation.', 'CONFLICT', { instanceName: name })
    }
    return false
  }
}
