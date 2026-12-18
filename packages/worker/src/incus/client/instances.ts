import { z } from 'zod'
import { digestCanonicalJsonValue } from '@qiln/core/server'
import { IncusError } from '../../errors'
import {
  IncusDeviceMapSchema,
  IncusExecMetadataSchema,
  IncusExecPayloadSchema,
  IncusInstanceConfigurationSchema,
  IncusInstanceCreatePayloadSchema,
  IncusInstanceFullSchema,
  type IncusDeviceMap,
  type IncusExecOptions,
  type IncusExecResult,
  type IncusInstanceConfiguration,
  type IncusInstanceCreatePayload,
  type IncusInstanceFull,
} from './schemas/instance'
import { IncusStateSchema, type IncusState } from './schemas/state'
import type { IIncusTransport } from './types'

const SHUTDOWN_OBSERVATION_MARGIN_MS = 30_000
const READ_TIMEOUT_MS = 15_000

/**
 * Image properties and volatile provider state are not writeable Qiln policy.
 * Every other local configuration entry must match the expected configuration.
 */
function managedConfiguration(config: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(config).filter(([key]) => !key.startsWith('volatile.') && !key.startsWith('image.')),
  )
}

export class IncusInstancesClient {
  constructor(private readonly transport: IIncusTransport) {}

  /**
   * Fetches the current state of a specific instance.
   */
  public async state(name: string): Promise<{ data: IncusState; etag?: string }> {
    const { data, etag } = await this.transport.read(`/instances/${encodeURIComponent(name)}/state`, 'GET', {
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    })
    const parsed = IncusStateSchema.safeParse(data)
    if (!parsed.success) {
      throw new IncusError('Failed to parse Incus state metadata', 'VALIDATION_ERROR', z.treeifyError(parsed.error))
    }
    return {
      data: parsed.data,
      etag,
    }
  }

  /**
   * Fetches the full definition of an instance.
   */
  public async get(name: string): Promise<{ data: IncusInstanceFull; etag?: string }> {
    const { data, etag } = await this.transport.read(`/instances/${encodeURIComponent(name)}`, 'GET', {
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    })
    const parsed = IncusInstanceFullSchema.safeParse(data)
    if (!parsed.success) {
      throw new IncusError(
        'Failed to parse Incus instance full metadata',
        'VALIDATION_ERROR',
        z.treeifyError(parsed.error),
      )
    }
    if (parsed.data.name !== name) {
      throw new IncusError('Incus returned an unexpected instance identity.', 'CONFLICT', {
        expectedName: name,
        actualName: parsed.data.name,
      })
    }
    return {
      data: parsed.data,
      etag,
    }
  }

  /**
   * Provisions a new container without inherited profiles.
   */
  public async create(payload: IncusInstanceCreatePayload): Promise<void> {
    const parsed = IncusInstanceCreatePayloadSchema.safeParse(payload)
    if (!parsed.success) {
      throw new IncusError('Invalid Incus Instance Create Payload', 'VALIDATION_ERROR', z.treeifyError(parsed.error))
    }
    await this.transport.operation('/instances', 'POST', {
      body: parsed.data,
    })
  }

  /**
   * Proves that an installation or personalized instance has exactly the
   * expected local devices and configuration while stopped.
   */
  public async verifyOffline(name: string, expected: IncusInstanceConfiguration): Promise<string> {
    const { data, etag } = await this.get(name)
    if (
      data.status !== 'Stopped' ||
      data.status_code !== 102 ||
      data.profiles?.length !== 0 ||
      data.ephemeral !== false ||
      !data.config ||
      !data.devices ||
      !etag?.trim()
    ) {
      throw new IncusError('Incus did not prove an offline, profile-free instance configuration.', 'CONFLICT', {
        name,
        status: data.status,
        profileCount: data.profiles?.length ?? null,
        hasEtag: Boolean(etag?.trim()),
      })
    }
    const actual = {
      config: managedConfiguration(data.config),
      devices: data.devices,
    }
    if (digestCanonicalJsonValue(actual) !== digestCanonicalJsonValue(expected)) {
      throw new IncusError('Incus instance configuration does not match its planned configuration.', 'CONFLICT', {
        name,
      })
    }
    return etag
  }

  /**
   * Personalizes a stopped installation instance exactly once.
   *
   * PATCH retains omitted keys and devices, so the initial managed configuration
   * must be a subset of the final one. Readback independently verifies the
   * resulting configuration before provisioning continues.
   */
  public async configureOffline(
    name: string,
    initial: IncusInstanceConfiguration,
    desired: IncusInstanceConfiguration,
  ): Promise<void> {
    const configuration = IncusInstanceConfigurationSchema.parse(desired)
    const etag = await this.verifyOffline(name, initial)
    if (
      Object.keys(initial.config).some(key => !Object.hasOwn(configuration.config, key)) ||
      Object.keys(initial.devices).some(key => !Object.hasOwn(configuration.devices, key))
    ) {
      throw new IncusError('Offline personalization cannot implicitly retain installation configuration.', 'CONFLICT', {
        name,
      })
    }
    await this.transport.operation(`/instances/${encodeURIComponent(name)}`, 'PATCH', {
      etag,
      body: {
        ...configuration,
        profiles: [],
      },
    })
    await this.verifyOffline(name, configuration)
  }

  /**
   * Merges devices into an instance's configuration, replacing same-named
   * devices. Used to attach the GPUs assigned to a stopped capsule.
   */
  public async patchDevices(name: string, devices: IncusDeviceMap): Promise<void> {
    const parsed = IncusDeviceMapSchema.safeParse(devices)
    if (!parsed.success) {
      throw new IncusError('Invalid Incus Instance Devices Payload', 'VALIDATION_ERROR', z.treeifyError(parsed.error))
    }
    await this.transport.operation(`/instances/${encodeURIComponent(name)}`, 'PATCH', {
      body: {
        devices: parsed.data,
      },
    })
  }

  /**
   * Powers on an existing container.
   */
  public async start(name: string): Promise<void> {
    await this.transport.operation(`/instances/${encodeURIComponent(name)}/state`, 'PUT', {
      body: {
        action: 'start',
      },
    })
  }

  /**
   * Forces a container to power off.
   */
  public async stop(name: string): Promise<void> {
    await this.transport.operation(`/instances/${encodeURIComponent(name)}/state`, 'PUT', {
      body: {
        action: 'stop',
        force: true,
      },
    })
  }

  /**
   * Requests a clean guest shutdown bounded by Incus. Callers must still
   * observe the instance stopped before relying on it.
   */
  public async shutdown(name: string, timeoutSeconds: number): Promise<void> {
    await this.transport.operation(`/instances/${encodeURIComponent(name)}/state`, 'PUT', {
      body: {
        action: 'stop',
        force: false,
        timeout: timeoutSeconds,
      },
      timeoutMs: timeoutSeconds * 1000 + SHUTDOWN_OBSERVATION_MARGIN_MS,
    })
  }

  /**
   * Deletes an existing container.
   */
  public async delete(name: string): Promise<void> {
    await this.transport.operation(`/instances/${encodeURIComponent(name)}`, 'DELETE')
  }

  /**
   * Runs one non-interactive command inside a running instance and returns its
   * recorded exit status.
   *
   * A non-zero exit is a result rather than an error; callers own that policy.
   * The deadline bounds observation only. Expiry or transport shutdown leaves
   * the guest process state unknown, and the command is never resubmitted.
   * Diagnostics deliberately omit command arguments and environment values.
   */
  public async exec(name: string, options: IncusExecOptions): Promise<IncusExecResult> {
    const parsed = IncusExecPayloadSchema.safeParse({
      command: options.command,
      user: options.user,
      group: options.group,
      cwd: options.cwd,
      environment: options.environment,
      'wait-for-websocket': false,
      interactive: false,
      'record-output': false,
    })
    if (!parsed.success) {
      throw new IncusError('Invalid Incus Instance Exec Payload', 'VALIDATION_ERROR', z.treeifyError(parsed.error))
    }
    const result = await this.transport.operation(`/instances/${encodeURIComponent(name)}/exec`, 'POST', {
      body: parsed.data,
      timeoutMs: options.timeoutMs,
    })
    if (result.kind === 'async') {
      const exit = IncusExecMetadataSchema.safeParse(result.operation.metadata)
      if (exit.success) {
        return {
          operationId: result.operation.id,
          exitCode: exit.data.return,
        }
      }
    }
    throw new IncusError(
      'Incus did not report a valid exit status for the guest command; its outcome is unknown.',
      'TRANSPORT_ERROR',
      {
        instance: name,
        operationId: result.kind === 'async' ? result.operation.id : null,
        uncertainProviderOutcome: true,
        terminalProviderStateObserved: false,
      },
    )
  }
}
