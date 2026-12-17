import { IncusError } from '../../../../../errors'
import type { SeedRecipeFiles } from '@qiln/core/server'
import type { IncusClient } from '../../../../../incus/client'
import type { CapsuleCreateRecipe } from '../types'
import type { CapsuleCreateExecutionState } from './state'

type ProjectClients = ReturnType<IncusClient['project']>

const STAGING_PARENT = '/var/lib/qiln'
const STAGING_DIRECTORY = '/var/lib/qiln/recipe'
const GUEST_ID = 1000
const GUEST_HOME = '/home/qiln'
const GUEST_PATH = '/usr/local/bin:/usr/bin:/bin'
const READINESS_TIMEOUT_MS = 10 * 60_000
const SHUTDOWN_TIMEOUT_SECONDS = 90
// cloud-init exits 2 when initialization finished with recoverable warnings.
const READY_EXIT_CODES = [0, 2] as const

export interface CapsuleCreateRecipeInstallInput {
  namespace: string
  instanceName: string
  recipe: CapsuleCreateRecipe
}

/**
 * Installs one accepted seed recipe into a provisioning capsule.
 *
 * The capsule boots once while its lifecycle remains `provisioning`, without a
 * GPU. The recipe is staged on the rebuildable rootfs, outside every managed
 * volume, and runs as the unprivileged runtime account. Application services
 * must gate themselves on recipe output, so they stay down until the next
 * normal start.
 *
 * Runtime uncertainty persists until the capsule is positively observed
 * stopped. Only then may an installation failure enter compensation.
 */
export class CapsuleCreateRecipeInstaller {
  constructor(private readonly incus: IncusClient) {}

  public async install(input: CapsuleCreateRecipeInstallInput, state: CapsuleCreateExecutionState): Promise<void> {
    const { bundle, directory } = input.recipe
    const { manifest } = bundle
    const project = this.incus.project(input.namespace)
    await this.stage(project, input.instanceName, bundle.files)
    state.runtimeUncertain = true
    let failure: unknown
    try {
      await project.instances.start(input.instanceName)
      await this.exec(project, input.instanceName, 'cloud-init readiness', {
        command: ['cloud-init', 'status', '--wait'],
        timeoutMs: READINESS_TIMEOUT_MS,
        accepted: READY_EXIT_CODES,
      })
      await this.exec(project, input.instanceName, `seed recipe '${manifest.name}' installation`, {
        command: ['/bin/bash', `${STAGING_DIRECTORY}/install.sh`],
        environment: {
          QILN_RECIPE_DIR: STAGING_DIRECTORY,
          QILN_APP_DIR: directory,
          QILN_SOURCE_REPOSITORY: manifest.source.repository,
          QILN_SOURCE_COMMIT: manifest.source.commit,
          QILN_UV_VERSION: manifest.uv.version,
          QILN_UV_SHA256: manifest.uv.sha256,
        },
        timeoutMs: manifest.timeout_seconds * 1000,
      })
    } catch (error: unknown) {
      failure = error
    }
    await this.stop(project, input.instanceName)
    state.runtimeUncertain = false
    if (failure !== undefined) {
      throw failure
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
   * Diagnostics name the step and exit status only, never arguments or
   * environment values.
   */
  private async exec(
    project: ProjectClients,
    instanceName: string,
    step: string,
    options: {
      command: string[]
      environment?: Record<string, string>
      timeoutMs: number
      accepted?: readonly number[]
    },
  ): Promise<void> {
    const { operationId, exitCode } = await project.instances.exec(instanceName, {
      command: options.command,
      user: GUEST_ID,
      group: GUEST_ID,
      cwd: GUEST_HOME,
      environment: { HOME: GUEST_HOME, PATH: GUEST_PATH, ...options.environment },
      timeoutMs: options.timeoutMs,
    })
    if (!(options.accepted ?? [0]).includes(exitCode)) {
      throw new IncusError(`Capsule ${step} failed.`, 'API_ERROR', { instanceName, step, operationId, exitCode })
    }
  }

  private async stop(project: ProjectClients, instanceName: string): Promise<void> {
    if (await this.stopped(project, instanceName)) {
      return
    }
    await project.instances.shutdown(instanceName, SHUTDOWN_TIMEOUT_SECONDS)
    if (!(await this.stopped(project, instanceName))) {
      throw new IncusError('Capsule did not stop after recipe installation.', 'CONFLICT', { instanceName })
    }
  }

  private async stopped(project: ProjectClients, instanceName: string): Promise<boolean> {
    const { data } = await project.instances.state(instanceName)
    return data.status === 'Stopped'
  }
}
