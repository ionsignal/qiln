import { INCUS_SPEC } from '../host/incus/spec'
import { INSTALLER_SPEC } from './spec'
import { InstallerError } from '../diagnostic/error'
import { atLeast } from '../host/incus/version'
import type { Layout } from './layout'

const GiB = 1_073_741_824

export interface HostRelease {
  distributionId: string
  distributionVersion: string
  kernelRelease: string
}

/**
 * The managed checkout as observed on the target. Working-tree state is not
 * inspected, because a Git status can run repository-configured hooks, and a
 * modified working tree is accepted anyway. `commit` is the HEAD that the
 * checkout currently has, and `origin` is its configured origin URL.
 */
export interface CheckoutObservation {
  path: string
  gitRoot: string | null
  commit: string | null
  origin: string | null
  packageName: string | null
}

/**
 * `address` is the source address that the target uses for outbound IPv4
 * traffic, which is the address that NAT proxy devices listen on.
 */
export interface HostObservation extends HostRelease {
  packageArchitecture: string
  machine: string
  memoryBytes: number
  address: string
  git: boolean
  checkout: CheckoutObservation | null
}

/**
 * The release and kernel expectations are shared by local and remote hosts.
 * The kernel floor is the one that Incus preparation enforces. Observation
 * stays with the caller.
 */
export function requireSupportedRelease(host: HostRelease, retry: string): void {
  const { distributionId, versionId } = INSTALLER_SPEC.supportedHost
  if (host.distributionId.toLowerCase() !== distributionId || host.distributionVersion !== versionId) {
    throw new InstallerError({
      code: 'UNSUPPORTED_UBUNTU_RELEASE',
      facts: [
        ['Detected release', `${host.distributionId.toLowerCase()} ${host.distributionVersion}`],
        ['Required release', `Ubuntu ${versionId}`],
      ],
      retry,
    })
  }
  const minimum = INCUS_SPEC.floors.kernel
  if (!atLeast(host.kernelRelease, minimum)) {
    throw new InstallerError({
      code: 'UNSUPPORTED_KERNEL_VERSION',
      facts: [
        ['Running kernel', host.kernelRelease],
        ['Minimum kernel', minimum],
      ],
      retry,
    })
  }
}

/**
 * The orchestrator memory limit must fit the total memory the target reports.
 * Only a limit written in whole GiB is judged, and an omitted limit is not
 * applied. This compares configuration with total memory, not free capacity.
 */
export function requireCapacity(layout: Layout, memoryBytes: number, retry: string): void {
  const match = /^([1-9][0-9]*)GiB$/.exec(layout.orchestrator.limits['limits.memory'] ?? '')
  if (match === null || Number(match[1]) * GiB <= memoryBytes) {
    return
  }
  throw new InstallerError({
    code: 'INSTALLATION_TARGET_CAPACITY',
    facts: [
      ['Memory limit', `${match[1]} GiB`],
      ['Observed memory', `${(memoryBytes / GiB).toFixed(1)} GiB total`],
    ],
    retry,
  })
}

/**
 * The managed checkout is cloned and read on the target with git, and Qiln
 * installs no packages, so a target without it is refused before any state is
 * written.
 */
export function requireGit(git: boolean, retry: string): void {
  if (git) {
    return
  }
  throw new InstallerError({
    code: 'SOURCE_GIT_MISSING',
    facts: [
      ['Tool', 'git'],
      ['Package', 'git'],
    ],
    retry,
  })
}
