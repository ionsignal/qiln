import { INCUS_SPEC, REQUIRED_PACKAGES, type IncusAction } from '../../../../host/incus/spec'
import { ARTIFACTS_MOUNTPOINT, STATE_MOUNTPOINT } from '../../../../host/mount'
import { INCUS_STEPS } from './steps'
import { reportApproval, stepsOf, type ApprovalScreen } from '../../../../terminal/approval'
import { rangeText } from '../../../../host/incus/idmap'
import { maskedUnits } from '../../../../host/incus/verify'
import { datasetNamesOf, ZFS_SPEC } from '../../../../host/zfs/spec'
import { actionsOf, instanceKey } from '../../../../host/incus/types'
import { mountText } from './format'
import type {
  AccessPlan,
  ApprovedPlan,
  CapturePlan,
  ClosePlan,
  IdRange,
  InitializePlan,
  Observation,
  OpenPlan,
  PackagesPlan,
  Plan,
  ReleasePlan,
  RepositoryPlan,
  RestorePlan,
} from '../../../../host/incus/types'
import type { Bundle } from '../../../../host/incus/plan'
import type { Reporter } from '../../../../terminal/reporter'
import type { DiagnosticFact } from '../../../../diagnostic/error'

export interface PlanPreview {
  observation: Observation
  plan: Plan
}

type Details = Partial<Record<IncusAction, string>>

export const BUNDLE_APPROVAL = 'Capture the package files, open Incus, and initialize it from the preseed'

const REPOSITORY_LASTING = 'APT refreshes every configured source, not only the approved repository.'
const GUARD_LASTING = 'The guard makes the daemon service refuse to start unless the recorded state dataset is mounted.'
const GUARD_NOT_ESTABLISHED = 'Protection against an administrator who runs the daemon directly.'
const BYTES_PER_MIB = 1_048_576

function megabytes(bytes: number): string {
  return `${(bytes / BYTES_PER_MIB).toFixed(1)} MiB`
}

function fileState(file: Observation['repository']['key']): string {
  switch (file.kind) {
    case 'absent':
      return 'absent'
    case 'file':
      return `regular file · SHA-256 ${file.sha256 ?? 'unknown'}`
    case 'other':
      return 'exists but is not a regular file'
  }
}

function accessState({ account, groupExists, member }: Observation['access']): string {
  const { group } = INCUS_SPEC.access
  if (!groupExists) {
    return `group ${group} does not exist`
  }
  return `${account} ${member ? 'is' : 'is not'} a member of ${group} (account database; not a test of SSH forwarding)`
}

function rangesState(ranges: readonly IdRange[] | null): string {
  if (ranges === null) {
    return 'unreadable'
  }
  return ranges.map(rangeText).join(', ') || 'no root range'
}

function hostFacts(observation: Observation): DiagnosticFact[] {
  const {
    system,
    runtime,
    repository,
    sysctl,
    guard,
    packages,
    software,
    services,
    listeners,
    access,
    idmap,
    zfs,
    stateMount,
    artifactsMount,
    state,
    api,
  } = observation
  const masked = maskedUnits(observation)
  return [
    ['Package architecture', system.packageArchitecture],
    ['Kernel', `${system.kernel} · ${system.machine} (required ${INCUS_SPEC.floors.kernel} or later)`],
    [
      'Runtime',
      `ZFS ${runtime.zfs ?? 'not found'} · ZFS module ${runtime.zfsModule ?? 'not found'} (required ${ZFS_SPEC.floor} or later) · LXC is read from the running daemon after the open and is not probed offline`,
    ],
    ['IPv4 forwarding', system.ipForward ? 'enabled' : 'disabled'],
    ['Zabbly key file', fileState(repository.key)],
    ['Zabbly source file', fileState(repository.source)],
    ['Incus package preferences', fileState(repository.preferences)],
    [
      'Sysctl override',
      `${fileState(sysctl.override)} · running ${INCUS_SPEC.sysctl.key}=${sysctl.apparmor ?? 'not reported'}`,
    ],
    [
      'Startup guard',
      `expectation ${fileState(guard.expectation)} · check ${fileState(guard.check)} · drop-in ${fileState(guard.dropIn)}`,
    ],
    ['Incus packages', packages.map(item => `${item.name} ${item.version}`).join(', ') || 'none installed'],
    [
      'Related software',
      software.map(item => `${item.name} ${item.version} (${item.architecture})`).join(', ') || 'none installed',
    ],
    [
      'Incus units',
      services.map(item => `${item.unit} ${item.load}/${item.enablement}/${item.activation}`).join(', ') ||
        'none reported',
    ],
    [
      'Masked units',
      masked.map(({ unit, runtime: temporary }) => (temporary ? `${unit} (runtime)` : unit)).join(', ') || 'none',
    ],
    ['TCP listeners', listeners.join(', ') || 'none'],
    ['Incus access', accessState(access)],
    [
      'Subordinate IDs',
      `/etc/subuid ${rangesState(idmap.uid)} · /etc/subgid ${rangesState(idmap.gid)} (root ranges as start:count; read just now)`,
    ],
    ['ZFS pool', zfs.pool === null ? 'not imported' : `${zfs.pool.name} · GUID ${zfs.pool.guid}`],
    [
      'Pool datasets',
      zfs.datasets.map(dataset => `${dataset.name} (${dataset.mounted ? 'mounted' : 'not mounted'})`).join(', ') ||
        'none',
    ],
    [
      'Top-level datasets',
      zfs.topLevel
        .map(
          dataset =>
            `${dataset.name} · GUID ${dataset.guid} · ${dataset.type} · mountpoint ${dataset.mountpoint.value} (${dataset.mountpoint.source}) · canmount ${dataset.canmount.value} (${dataset.canmount.source}) · ${dataset.mounted ? 'mounted' : 'not mounted'}`,
        )
        .join(', ') || 'none',
    ],
    ['State mount', mountText(stateMount, STATE_MOUNTPOINT)],
    ['Artifacts mount', mountText(artifactsMount, ARTIFACTS_MOUNTPOINT)],
    [
      'State directory',
      state.empty
        ? 'empty'
        : `not empty · retained Incus metadata ${state.metadata ? 'present' : 'not found'} (entries only, not their contents)`,
    ],
    [
      'Incus API',
      api === null
        ? 'not read; the Incus service is not running, and inspection neither starts units nor reads through a socket that would start it'
        : `server ${api.server.version} · LXC ${api.server.lxc ?? 'not reported'} (daemon-reported) · ${api.server.clustered ? 'clustered' : 'standalone'} · ${api.projects.length} projects · ${api.pools.length} pools · ${api.instances.length} instances · ${api.images} images`,
    ],
  ]
}

function repositoryDetails(plan: RepositoryPlan): Details {
  const { uri, suite } = INCUS_SPEC.repository
  return {
    'add-repository': `${uri} (${suite}) signing key and source for ${plan.architecture}`,
    'refresh-lists': 'update every configured APT source, not only Zabbly',
  }
}

function closeScreen(plan: ClosePlan): ApprovalScreen {
  const { units, sysctl } = INCUS_SPEC
  const { repository } = plan
  const details: Details = {
    close: `mask ${units.join(', ')}; ${sysctl.file} sets ${sysctl.key}=${sysctl.value}`,
    ...(repository === null ? {} : repositoryDetails(repository)),
  }
  return {
    title: 'Proposed closing of the host to Incus',
    steps: stepsOf(actionsOf(plan), INCUS_STEPS, details),
    stays:
      'Packages, pools, mounts, and every other unit and file. incus-lxcfs.service is not masked, and package scripts start it.',
    lasting: `Units stay masked, including incus-startup, so the host does not stop Incus instances when it halts.${repository === null ? '' : ` ${REPOSITORY_LASTING}`}`,
    notEstablished:
      'Masks do not stop an administrator who runs the daemon directly, and containers starting with the AppArmor restriction enabled is not established.',
  }
}

function repositoryScreen(plan: RepositoryPlan): ApprovalScreen {
  return {
    title: 'Proposed repository',
    steps: stepsOf(actionsOf(plan), INCUS_STEPS, repositoryDetails(plan)),
    stays: 'Packages, pools, mounts, and units; no package is installed.',
    lasting: REPOSITORY_LASTING,
    notEstablished: 'Which Incus build will be selected; the package step shows it and asks again.',
  }
}

function packagesScreen(plan: PackagesPlan): ApprovalScreen {
  const { versions, stageDirectory, repository } = INCUS_SPEC
  const details: Details = {
    'pin-versions': `${repository.preferencesFile} pins ${REQUIRED_PACKAGES.join(' and ')} to exactly ${plan.preferences.version} and excludes every other version`,
    'install-packages': `${plan.install.map(change => `${change.name} ${change.version}`).join(', ')}; downloaded packages are kept in ${stageDirectory}`,
  }
  return {
    title: 'Proposed packages',
    steps: stepsOf(actionsOf(plan), INCUS_STEPS, details),
    stays: 'No unit is opened and no pool is touched. Containers only; the VM stack is out of scope.',
    lasting: `The Zabbly stable channel moves. Qiln selected the newest build that APT lists from ${versions.minimum} up to, not including, ${versions.maximumExclusive}, and the pin keeps other builds out until it is deliberately changed. A monthly release stops receiving upstream security fixes once its successor ships, so a retained build keeps its bytes but accumulates known, unpatched exposure. The package sysctls apply host-wide. The downloaded packages stay on the root volume, which Qiln never empties, until a capture copies them to the artifacts dataset. Purging the Incus packages deletes /var/lib/incus (the state dataset), which Qiln cannot prevent.`,
    notEstablished:
      'Runtime readiness, and that the selected build is free of known vulnerabilities. A package script that unmasks a unit or starts the daemon is detected afterwards, not prevented.',
  }
}

function captureScreen(plan: CapturePlan): ApprovalScreen {
  const names = datasetNamesOf(plan.pool)
  const bytes = plan.manifest.reduce((total, entry) => total + entry.size, 0)
  return {
    title: 'Proposed capture',
    steps: stepsOf(actionsOf(plan), INCUS_STEPS, {
      capture: `${plan.manifest.length} package files, ${megabytes(bytes)} in total, copied from ${INCUS_SPEC.stageDirectory} to ${names.artifacts} mounted at ${ARTIFACTS_MOUNTPOINT}; each file is checked against its approved size and SHA-256 before and after the copy, then the dataset is unmounted`,
    }),
    stays: `Packages, pools, the state and storage datasets, and the staging directory, which Qiln never empties.`,
    lasting: `The artifacts dataset keeps the package files, and their manifest with its digests is retained with this deployment. The dataset is never mounted at boot. A retained build keeps its bytes but accumulates known, unpatched exposure once upstream support ends.`,
    notEstablished:
      'That the copied files still match after a later mount, or that the Incus build is free of known vulnerabilities. The copied content is checked inside the mount window, because the unmounted dataset cannot be read afterwards.',
  }
}

function restoreScreen(plan: RestorePlan): ApprovalScreen {
  const { repository } = INCUS_SPEC
  const names = datasetNamesOf(plan.pool)
  const bytes = plan.manifest.reduce((total, entry) => total + entry.size, 0)
  return {
    title: 'Proposed restore of the retained packages',
    steps: stepsOf(actionsOf(plan), INCUS_STEPS, {
      'pin-versions': `${repository.preferencesFile} pins ${REQUIRED_PACKAGES.join(' and ')} to exactly ${plan.preferences.version} and excludes every other version`,
      restore: `${plan.manifest.length} retained package files, ${megabytes(bytes)} in total, installed from ${names.artifacts} mounted at ${ARTIFACTS_MOUNTPOINT}; each file is checked against its approved size and SHA-256, APT resolves only from those files with its package lists and sources emptied, then the dataset is unmounted`,
    }),
    stays:
      'Every APT source and package list, and every unit. No repository is contacted and no newer build is substituted. The install is refused before any change if APT would upgrade or remove a package, or plan one outside the retained files.',
    lasting:
      'The retained build keeps its bytes but accumulates known, unpatched exposure once upstream support ends. The package sysctls apply host-wide, and the preferences file keeps other builds out until it is deliberately changed. Purging the Incus packages deletes /var/lib/incus (the state dataset), which Qiln cannot prevent.',
    notEstablished:
      'Runtime readiness, and that the retained build is free of known vulnerabilities. The files are checked inside the mount window, because the unmounted dataset cannot be read afterwards. A package script that unmasks a unit or starts the daemon is detected afterwards, not prevented.',
  }
}

function openScreen(plan: OpenPlan): ApprovalScreen {
  const { retained } = plan
  const { guard, idmap, open } = INCUS_SPEC
  const units = open.units.join(', ')
  const writes = 'The daemon writes its metadata to the state dataset when it opens.'
  const guardDetail = `${guard.expectationFile}, ${guard.checkFile}, and ${guard.dropInFile} for pool ${plan.pool} (GUID ${plan.guid})`
  if (retained === null) {
    return {
      title: 'Proposed open',
      steps: stepsOf(actionsOf(plan), INCUS_STEPS, {
        guard: guardDetail,
        open: `unmask and start ${units}; the state directory (${datasetNamesOf(plan.pool).state} at ${STATE_MOUNTPOINT}) must be empty and each subordinate-ID file must list a root range of at least ${idmap.minimum} IDs`,
      }),
      stays:
        'Packages, pools, and instances. Nothing is initialized, the other Incus units stay masked, and Qiln writes no file but the guard files.',
      lasting: `${GUARD_LASTING} ${writes}`,
      notEstablished: `Initialization, which needs its own approval. ${GUARD_NOT_ESTABLISHED}`,
    }
  }
  return {
    title: 'Proposed reopen of the preserved installation',
    steps: stepsOf(actionsOf(plan), INCUS_STEPS, {
      guard: guardDetail,
      open: `reopen the installation preserved by deployment ${retained.origin} (server certificate SHA-256 ${retained.identity.certificateFingerprint.slice(0, 12)}); its retained metadata and every recorded subordinate-ID root range must be present`,
    }),
    stays:
      'Packages, pools, and instances. Nothing is initialized, no instance is started, and Qiln writes no file but the guard files.',
    lasting: `${GUARD_LASTING} ${writes} A daemon of a different version could migrate the retained database, which is why the recorded package versions are required first.`,
    notEstablished: `That the preserved workloads work. ${GUARD_NOT_ESTABLISHED}`,
  }
}

function initializeScreen(plan: InitializePlan): ApprovalScreen {
  const { network } = INCUS_SPEC
  return {
    title: 'Proposed initialization',
    steps: stepsOf(actionsOf(plan), INCUS_STEPS, {
      initialize: `register pool ${plan.pool} (GUID ${plan.guid}) on ${datasetNamesOf(plan.pool).incus} and the managed bridge ${network.name} (${network.subnet})`,
    }),
    stays:
      'The default profile, the state and artifacts datasets, and the local-only API (no remote listener). No image, instance, or project is created.',
    lasting: 'Initialization is not atomic, and Qiln never relies on a rollback.',
    notEstablished: 'Runtime readiness.',
  }
}

function bundleScreen([capture, open, initialize]: Bundle): ApprovalScreen {
  return {
    title: 'Proposed capture, open, and initialization',
    steps: [...captureScreen(capture).steps, ...openScreen(open).steps, ...initializeScreen(initialize).steps],
    covers:
      'These steps run in this order under this one approval. Each is planned again from a fresh inspection just before it runs and is applied only if it is exactly what is shown here; anything else is shown and approved on its own. Socket access asks separately.',
    stays:
      'Packages, the pool and its datasets beyond what is listed, the default profile, and the staging directory, which Qiln never empties. The other Incus units stay masked, the API is local-only (no remote listener), no image, instance, or project is created, and Qiln writes no file but the guard files.',
    lasting: `${GUARD_LASTING} The daemon writes its metadata to the state dataset when it opens. The artifacts dataset keeps the package files, their manifest with its digests is retained with this deployment, and the dataset is never mounted at boot. A retained build keeps its bytes but accumulates known, unpatched exposure once upstream support ends. Initialization is not atomic, and Qiln never relies on a rollback.`,
    notEstablished: `Runtime readiness, and that the Incus build is free of known vulnerabilities. What the open and the initialization require of the host is observed only after the steps before them, so either can still be refused: the earlier steps then stay applied and verified, nothing is rolled back, and prepare asks again for what remains. The copied files are checked inside the mount window. ${GUARD_NOT_ESTABLISHED}`,
  }
}

function accessScreen(plan: AccessPlan): ApprovalScreen {
  return {
    title: 'Proposed socket access',
    steps: stepsOf(actionsOf(plan), INCUS_STEPS, { 'grant-access': `add ${plan.account} to ${plan.group}` }),
    stays: 'Socket permissions, SSH configuration, other groups, and other accounts.',
    lasting:
      'Members have root-equivalent authority over Incus and the host. Qiln never removes the membership, and it applies to new SSH connections only.',
    notEstablished: 'That SSH forwarding to the socket works; the first new connection that uses it shows that.',
  }
}

function releaseScreen(plan: ReleasePlan): ApprovalScreen {
  const inventory = plan.instances
    .map(instance => `${instanceKey(instance)} (${instance.timeoutSeconds}s)`)
    .join(', ')
  return {
    title: 'Proposed release',
    steps: stepsOf(actionsOf(plan), INCUS_STEPS, {
      'stop-workloads': `set boot.autostart=false on every instance, then request graceful stops one at a time in this order: ${inventory || 'no instances'}. Each timeout is shown in parentheses. Already-stopped instances are skipped. No forced stop is attempted.`,
      release: `after a fresh inspection confirms every approved instance stopped with autostart disabled, mask every Incus unit persistently, then stop the sockets and services; pool ${plan.pool} (GUID ${plan.guid}) stays imported for the separate ZFS export`,
    }),
    covers: `The inventory is checked again before any change. Ephemeral instances are refused, and the requested timeouts of instances not already stopped must fit the ${INCUS_SPEC.release.stopBudgetSeconds}-second budget.`,
    stays: 'Packages and the pool. Qiln does not query Incus after releasing the daemon.',
    lasting:
      'boot.autostart=false stays set on each instance, and Incus stays stopped and masked until a later prepare reopens it. A failed or interrupted stop leaves its outcome uncertain and blocks removal and preparation until resolved outside Qiln.',
    notEstablished:
      'The total shutdown duration or a clean application shutdown. The requested timeouts do not bound all cleanup, and guest systemd may kill a service that exceeds its own stop limit.',
  }
}

function screenOf(plan: ApprovedPlan): ApprovalScreen {
  switch (plan.kind) {
    case 'close':
      return closeScreen(plan)
    case 'repository':
      return repositoryScreen(plan)
    case 'packages':
      return packagesScreen(plan)
    case 'capture':
      return captureScreen(plan)
    case 'restore':
      return restoreScreen(plan)
    case 'open':
      return openScreen(plan)
    case 'initialize':
      return initializeScreen(plan)
    case 'access':
      return accessScreen(plan)
    case 'release':
      return releaseScreen(plan)
  }
}

export function approvalLabel(plan: ApprovedPlan): string {
  switch (plan.kind) {
    case 'close':
      if (plan.repository === null) {
        return 'Close the host to Incus'
      }
      return plan.repository.add ? 'Close Incus and add the Zabbly repository' : 'Close Incus and refresh APT'
    case 'repository':
      return plan.add ? 'Add the Zabbly repository and refresh APT' : 'Refresh APT package lists'
    case 'packages':
      return 'Pin and install the selected Incus packages'
    case 'capture':
      return 'Copy the installed Incus package files to the artifacts dataset'
    case 'restore':
      return 'Pin and restore the retained Incus packages from the artifacts dataset'
    case 'open':
      return plan.retained === null ? 'Open Incus on the state dataset' : 'Reopen the preserved Incus installation'
    case 'initialize':
      return 'Initialize Incus from the preseed'
    case 'access':
      return `Grant ${plan.account} root-equivalent Incus access`
    case 'release':
      return 'Stop Incus workloads and mask Incus'
  }
}

/**
 * Renders what was observed and what the approval that follows would do. A
 * proposed screen describes a plan only: nothing in it has been applied until
 * that approval.
 */
export function reportPlan(reporter: Reporter, { observation, plan }: PlanPreview): void {
  switch (plan.kind) {
    case 'refused':
      reporter.section('Observed on the host (read-only)')
      reporter.facts(hostFacts(observation))
      return
    case 'select':
      return
    case 'ready':
      reporter.section('Incus baseline')
      reporter.facts([
        [
          'Incus',
          `pool ${plan.pool} · GUID ${plan.guid} · the pinned packages, local Unix-socket API, pool, bridge, recorded state mount, and administrator group membership match the baseline. The default profile, instances, and images are not part of this check, and SSH forwarding to the socket was not tested.`,
        ],
      ])
      return
    case 'stopped':
      reporter.section('Incus release')
      reporter.facts([
        [
          'Incus',
          'every Incus unit was observed inactive, and a verified release is already retained, so there is nothing to release. This is point-in-time: nothing was run or recorded.',
        ],
      ])
      return
    default:
      reportApproval(reporter, screenOf(plan))
  }
}

export function reportBundle(reporter: Reporter, bundle: Bundle): void {
  reportApproval(reporter, bundleScreen(bundle))
}
