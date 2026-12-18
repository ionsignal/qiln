import { IncusError } from '../../../../../errors'
import type { SeedUse } from '../../../../seed'
import type {
  CapsuleCreateInstallationPlan,
  CapsuleCreateInstanceResource,
  CapsuleCreateVolumeResource,
} from './types'

/**
 * The builder retains its capsule instance and application volume. Only their
 * initial configuration differs from normal capsule provisioning.
 *
 * Construct the installation device map from an allowlist rather than removing
 * selected devices from the final map. Future Blueprint capabilities cannot
 * silently enter the pristine installation environment.
 */
export function installationPlan(
  seed: SeedUse | null,
  instance: CapsuleCreateInstanceResource,
  volumes: readonly CapsuleCreateVolumeResource[],
): CapsuleCreateInstallationPlan | null {
  if (!seed || seed.binding.role !== 'builder') {
    return null
  }
  const { binding, build } = seed
  const volume = volumes.find(candidate => candidate.blueprintVolumeName === binding.volumeName)
  const root = instance.devices.root
  const network = instance.devices.eth0
  const application = instance.devices[binding.volumeName]
  if (
    !volume ||
    !volume.versioned ||
    volume.readonly ||
    volume.source !== null ||
    volume.mountPath !== build.identity.mountPath ||
    volume.shifted !== build.identity.shifted ||
    volume.pool !== build.pool ||
    root?.type !== 'disk' ||
    root.path !== '/' ||
    root.pool !== build.pool ||
    network?.type !== 'nic' ||
    application?.type !== 'disk' ||
    application.source !== volume.volumeName ||
    application.pool !== build.pool ||
    application.path !== volume.mountPath
  ) {
    throw new IncusError('The installation plan contradicts its accepted seed build.', 'CONFLICT', {
      operationId: binding.operationId,
      buildId: build.id,
    })
  }
  return {
    volume,
    instance: {
      ...instance,
      config: { ...build.identity.installation.config },
      devices: {
        root,
        eth0: network,
        [binding.volumeName]: application,
      },
    },
  }
}
