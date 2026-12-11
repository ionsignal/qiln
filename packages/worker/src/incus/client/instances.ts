import { z } from 'zod'
import { IncusError } from '../../errors'
import {
  IncusDeviceMapSchema,
  IncusInstanceCreatePayloadSchema,
  IncusInstanceFullSchema,
  type IncusDeviceMap,
  type IncusInstanceCreatePayload,
  type IncusInstanceFull,
} from './schemas/instance'
import { IncusStateSchema, type IncusState } from './schemas/state'
import type { IIncusTransport } from './types'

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
   * Deletes an existing container.
   */
  public async delete(name: string): Promise<void> {
    await this.transport.operation(`/instances/${encodeURIComponent(name)}`, 'DELETE')
  }
}
