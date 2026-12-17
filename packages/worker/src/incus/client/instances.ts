import { z } from 'zod'
import { IncusError } from '../../errors'
import {
  IncusDeviceMapSchema,
  IncusExecMetadataSchema,
  IncusExecPayloadSchema,
  IncusInstanceCreatePayloadSchema,
  IncusInstanceFullSchema,
  type IncusDeviceMap,
  type IncusExecOptions,
  type IncusExecResult,
  type IncusInstanceCreatePayload,
  type IncusInstanceFull,
} from './schemas/instance'
import { IncusStateSchema, type IncusState } from './schemas/state'
import type { IIncusTransport } from './types'

const SHUTDOWN_OBSERVATION_MARGIN_MS = 30_000

export class IncusInstancesClient {
  constructor(private readonly transport: IIncusTransport) {}

  /**
   * Fetches the current state of a specific instance.
   */
  public async state(name: string): Promise<{ data: IncusState; etag?: string }> {
    const { data, etag } = await this.transport.read(`/instances/${encodeURIComponent(name)}/state`, 'GET')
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
    const { data, etag } = await this.transport.read(`/instances/${encodeURIComponent(name)}`, 'GET')
    const parsed = IncusInstanceFullSchema.safeParse(data)
    if (!parsed.success) {
      throw new IncusError(
        'Failed to parse Incus instance full metadata',
        'VALIDATION_ERROR',
        z.treeifyError(parsed.error),
      )
    }
    return {
      data: parsed.data,
      etag,
    }
  }

  /**
   * Provisions a new container by cloning a source image.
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
