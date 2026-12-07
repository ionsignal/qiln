import { extractIpv4 } from '../../../incus/utils'
import { isObservedTerminalProviderFailure } from '../../../incus/client/transport/response'
import { capsuleInstanceName } from '../resource/identity'
import type { IncusClient } from '../../../incus/client/index'
import type { ProjectService } from '../../project'
import type { CapsuleRuntimeObservation } from './types'

/**
 * Reads one capsule's live Incus state without mutating either Incus or the
 * durable capsule record.
 *
 * Incus-specific status interpretation belongs here so the runtime reconciler
 * and operation executors can operate on a small, explicit observation
 * vocabulary.
 */
export class CapsuleRuntimeObserver {
  constructor(
    private readonly incus: IncusClient,
    private readonly project: ProjectService,
  ) {}

  public async observe(ownerId: string, capsuleId: string): Promise<CapsuleRuntimeObservation> {
    const project = this.incus.project(this.project.getNamespace(ownerId))
    try {
      const { data } = await project.instances.state(capsuleInstanceName(capsuleId))
      if (data.status === 'Running') {
        return {
          kind: 'confirmed',
          status: 'online',
          runtimeIp: extractIpv4(data.network),
          providerStatus: 'Running',
        }
      }
      if (data.status === 'Stopped') {
        return {
          kind: 'confirmed',
          status: 'offline',
          runtimeIp: null,
          providerStatus: 'Stopped',
        }
      }
      return {
        kind: 'unsupported',
        providerStatus: data.status,
      }
    } catch (error: unknown) {
      if (isObservedTerminalProviderFailure(error) && error.code === 'NOT_FOUND') {
        return {
          kind: 'missing',
        }
      }
      return {
        kind: 'unavailable',
        error,
      }
    }
  }
}
