import { IncusError } from '../../../../../errors'
import { isObservedTerminalProviderFailure } from '../../../../../incus/client/transport/response'
import type { CapsuleOperationFailureCode, SeedInstallationPolicy, SeedRecipeFiles } from '@qiln/core/server'
import type { IncusClient, IncusExecResult } from '../../../../../incus/client'
import type { SeedInstallation } from '../../../../seed'
import type { CapsuleCreateInstanceResource } from '../resource/types'
import type { CapsuleCreateExecutionState } from './state'

type ProjectClients = ReturnType<IncusClient['project']>
type InstallationPhase = 'start' | 'verify_start' | 'readiness' | 'install' | 'shutdown'

interface InstallationFailure {
  error: unknown
  phase: InstallationPhase
}

interface BootOutcome {
  result?: IncusExecResult
  failure?: InstallationFailure
}

const STAGING_PARENT = '/var/lib/qiln'
const STAGING_DIRECTORY = '/var/lib/qiln/recipe'
const READINESS_TIMEOUT_MS = 10 * 60_000
const SHUTDOWN_TIMEOUT_SECONDS = 90
const READY_EXIT_CODES = [0, 2] as const

class GuestExitError extends IncusError {
  constructor(step: string, result: IncusExecResult, reason?: CapsuleOperationFailureCode) {
    super(
      `Capsule ${step} failed with exit code ${result.exitCode}.`,
      'API_ERROR',
      {
        step,
        operationId: result.operationId,
        exitCode: result.exitCode,
        terminalProviderStateObserved: true,
        uncertainProviderOutcome: false,
      },
      reason,
    )
  }
}

export interface CapsuleCreateRecipeInstallInput {
  namespace: string
  instance: CapsuleCreateInstanceResource
  installation: SeedInstallation
}

/**
 * Keep installation diagnostics useful without persisting arbitrary provider
 * messages, command arguments, recipe contents or environment values.
 */
function installationFailure(error: unknown, phase: InstallationPhase): IncusError {
  if (error instanceof GuestExitError) {
    return error
  }
  return new IncusError(`Seed installation failed during '${phase}'.`, 'TRANSPORT_ERROR', {
    phase,
    providerCode: error instanceof IncusError ? error.code : 'UNKNOWN',
    uncertainProviderOutcome: true,
    terminalProviderStateObserved: false,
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
export class CapsuleCreateRecipeInstaller {
  constructor(private readonly incus: IncusClient) {}

  public async install(
    input: CapsuleCreateRecipeInstallInput,
    state: CapsuleCreateExecutionState,
  ): Promise<string> {
    const { instance, installation } = input
    const { build, bundle } = installation
    const project = this.incus.project(input.namespace)
    const { instanceName } = instance
    try {
      await project.instances.verifyOffline(instanceName, {
        config: instance.config,
        devices: instance.devices,
      })
      await this.incus.images.verify(instance.rootfsImagePin, build.identity.architecture)
      await this.stage(project, instanceName, bundle.files)
    } catch (error: unknown) {
      if (!isObservedTerminalProviderFailure(error)) {
        state.providerOwnershipUncertain = true
      }
      throw error
    }
    state.runtimeUncertain = true
    const { result, failure } = await this.boot(project, instanceName, installation)
    let alreadyStopped: boolean
    try {
      alreadyStopped = await this.stop(project, instanceName)
    } catch (error: unknown) {
      throw new IncusError('Recipe provisioning did not establish safe shutdown.', 'TRANSPORT_ERROR', {
        buildId: build.id,
        phase: 'shutdown',
        failedPhase: failure?.phase ?? null,
        installationOperationId: result?.operationId ?? null,
        installationExitCode: failure?.error instanceof GuestExitError ? failure.error.details : null,
        shutdownCode: error instanceof IncusError ? error.code : 'UNKNOWN',
        uncertainProviderOutcome: true,
        terminalProviderStateObserved: false,
      })
    }
    if (failure) {
      const rejectedStart =
        failure.phase === 'start' && alreadyStopped && isObservedTerminalProviderFailure(failure.error)
      state.runtimeUncertain = !rejectedStart && !(failure.error instanceof GuestExitError)
      throw installationFailure(failure.error, failure.phase)
    }
    if (!result) {
      throw new IncusError('Seed installation did not produce confirmed execution evidence.', 'CONFLICT')
    }
    await project.instances.verifyOffline(instanceName, {
      config: instance.config,
      devices: instance.devices,
    })
    state.runtimeUncertain = false
    return result.operationId
  }

  /**
   * The installation instance remains stopped throughout personalization.
   * A failed conditional update or readback must not authorize compensation
   * against an instance whose configuration can no longer be proven.
   */
  public async personalize(
    namespace: string,
    initial: CapsuleCreateInstanceResource,
    desired: CapsuleCreateInstanceResource,
    state: CapsuleCreateExecutionState,
  ): Promise<void> {
    if (initial.instanceName !== desired.instanceName) {
      throw new IncusError('Personalization cannot replace the installation instance.', 'CONFLICT')
    }
    try {
      await this.incus.project(namespace).instances.configureOffline(
        initial.instanceName,
        { config: initial.config, devices: initial.devices },
        { config: desired.config, devices: desired.devices },
      )
    } catch (error: unknown) {
      state.providerOwnershipUncertain = true
      throw error
    }
  }

  /**
   * Boots the installation capsule and runs the reviewed recipe, recording the
   * phase reached so a failure can be classified after shutdown.
   */
  private async boot(
    project: ProjectClients,
    instanceName: string,
    { build, bundle }: SeedInstallation,
  ): Promise<BootOutcome> {
    const { manifest } = bundle
    const policy = build.identity.installation
    let phase: InstallationPhase = 'start'
    try {
      await project.instances.start(instanceName)
      phase = 'verify_start'
      const { data } = await project.instances.state(instanceName)
      if (data.status !== 'Running') {
        throw new IncusError('Recipe boot did not produce a running capsule.', 'CONFLICT')
      }
      phase = 'readiness'
      await this.exec(project, instanceName, policy, 'cloud-init readiness', {
        command: ['/usr/bin/cloud-init', 'status', '--wait'],
        timeoutMs: READINESS_TIMEOUT_MS,
        accepted: READY_EXIT_CODES,
      })
      phase = 'install'
      const result = await this.exec(project, instanceName, policy, 'seed recipe installation', {
        command: ['/bin/bash', `${STAGING_DIRECTORY}/install.sh`],
        environment: {
          QILN_RECIPE_DIR: STAGING_DIRECTORY,
          QILN_APP_DIR: build.identity.mountPath,
          QILN_SOURCE_REPOSITORY: manifest.source.repository,
          QILN_SOURCE_COMMIT: manifest.source.commit,
          QILN_UV_VERSION: manifest.uv.version,
          QILN_UV_SHA256: manifest.uv.sha256,
        },
        timeoutMs: manifest.timeout_seconds * 1000,
        reason: 'RECIPE_INSTALLATION_FAILED',
      })
      return { result }
    } catch (error: unknown) {
      return { failure: { error, phase } }
    }
  }

  private async stage(project: ProjectClients, instanceName: string, files: SeedRecipeFiles): Promise<void> {
    for (const path of [STAGING_PARENT, STAGING_DIRECTORY]) {
      await project.files.write(instanceName, path, '', { uid: 0, gid: 0, mode: '0755', type: 'directory' })
    }
    for (const [name, content] of Object.entries(files)) {
      await project.files.write(instanceName, `${STAGING_DIRECTORY}/${name}`, content, {
        uid: 0,
        gid: 0,
        mode: name === 'install.sh' ? '0755' : '0644',
        type: 'file',
        write: 'overwrite',
      })
    }
  }

  /**
   * Incus merges instance environment variables with exec's environment.
   * Explicitly clear that inherited environment before running reviewed code.
   * A rejected exit carries `reason` when the step has a public outcome.
   */
  private async exec(
    project: ProjectClients,
    instanceName: string,
    policy: SeedInstallationPolicy,
    step: string,
    options: {
      command: string[]
      environment?: Record<string, string>
      timeoutMs: number
      accepted?: readonly number[]
      reason?: CapsuleOperationFailureCode
    },
  ): Promise<IncusExecResult> {
    const environment = {
      HOME: policy.home,
      PATH: policy.path,
      LANG: 'C.UTF-8',
      ...options.environment,
    }
    const result = await project.instances.exec(instanceName, {
      command: [
        '/usr/bin/env',
        '-i',
        ...Object.entries(environment).map(([key, value]) => `${key}=${value}`),
        ...options.command,
      ],
      user: policy.user,
      group: policy.group,
      cwd: policy.home,
      environment: {},
      timeoutMs: options.timeoutMs,
    })
    if (!(options.accepted ?? [0]).includes(result.exitCode)) {
      throw new GuestExitError(step, result, options.reason)
    }
    return result
  }

  /**
   * A rejected start is safe only if the guest was already stopped. Shutting
   * down a running guest cannot reconcile a contradictory start result.
   */
  private async stop(project: ProjectClients, instanceName: string): Promise<boolean> {
    const { data } = await project.instances.state(instanceName)
    if (data.status === 'Stopped') {
      return true
    }
    if (data.status !== 'Running') {
      throw new IncusError('Recipe shutdown encountered an unsupported runtime state.', 'CONFLICT', {
        instanceName,
        providerStatus: data.status,
      })
    }
    await project.instances.shutdown(instanceName, SHUTDOWN_TIMEOUT_SECONDS)
    const stopped = await project.instances.state(instanceName)
    if (stopped.data.status !== 'Stopped') {
      throw new IncusError('Capsule did not stop after recipe installation.', 'CONFLICT', { instanceName })
    }
    return false
  }
}
