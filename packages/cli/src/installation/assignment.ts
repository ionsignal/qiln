import { InstallerError } from '../diagnostic/error'
import { phase } from '../aws/deployment/observe/facts'
import { handedOff } from '../aws/deployment/handoff/stage'
import { requireStorageReleased, retainedPreseedBytes } from '../aws/deployment/incus/facts'
import { requirePoolReleased } from '../aws/deployment/zfs/facts'
import { sameJson } from '../json'
import { rootOf } from './checkout/judge'
import { requireSettled } from './journal/facts'
import { observe, type Observation } from './observe'
import { planOf, type PlanRequest } from './plan'
import { requireIncusExtensions } from './preflight/incus'
import { requireInputs, type InstallationRecord } from './records'
import { pinned, type InstallationState } from './state'
import { inputsOf } from './types'
import * as journal from './journal/records'
import * as startup from './startup/records'
import type { Deployment } from '../aws/deployment/types'
import type { IncusRecord } from '../aws/deployment/incus/types'
import type { ZfsRecord } from '../aws/deployment/zfs/types'
import type { Dir } from '../state/files'
import type { ConfigureEvidence } from './journal/types'
import type { Retry } from './retry'
import type { StartupEvidence } from './startup/types'
import type { HostAccess } from './target/types'

export interface Link {
  deployment: Deployment
  zfs: ZfsRecord | null
  incus: IncusRecord | null
}

export interface AssignmentCheck {
  directory: Dir
  record: InstallationRecord
  host: HostAccess
  links(): Promise<Link[]>
  retry: Retry
}

export function refusal(installation: string, reason: string, retry: string): InstallerError {
  return new InstallerError({
    code: 'INSTALLATION_REASSIGNMENT_REFUSED',
    facts: [
      ['Installation', installation],
      ['Reason', reason],
    ],
    retry,
  })
}

function requireHandoffs(links: readonly Link[], assigned: number, installation: string, retry: string): void {
  for (let age = 1; age <= assigned; age++) {
    const { deployment, zfs, incus } = links[age]
    if (
      !handedOff(deployment) ||
      phase(deployment) !== 'handed-off' ||
      deployment.successor.to !== links[age - 1].deployment.id
    ) {
      throw refusal(
        installation,
        `Deployment ${deployment.id} did not verifiably hand its retained volume to the next deployment of the chain.`,
        retry,
      )
    }
    requirePoolReleased(zfs, deployment.id)
    requireStorageReleased(incus, deployment.id)
  }
}

function poolOf({ zfs }: Link) {
  const pool = zfs?.pool
  return pool === undefined || pool === null ? null : { name: pool.name, guid: pool.guid, datasets: pool.datasets }
}

function sameStorage(left: Link, right: Link): boolean {
  const certificate = left.incus?.identity?.certificateFingerprint
  const preseed = retainedPreseedBytes(left.incus)?.sha256
  const pool = poolOf(left)
  return (
    certificate !== undefined &&
    preseed !== undefined &&
    pool !== null &&
    certificate === right.incus?.identity?.certificateFingerprint &&
    preseed === retainedPreseedBytes(right.incus)?.sha256 &&
    sameJson(pool, poolOf(right))
  )
}

function requireAssignable(
  record: InstallationRecord,
  configuration: ConfigureEvidence | null,
  startupEvidence: StartupEvidence | null,
  links: readonly Link[],
  retry: string,
): InstallationState {
  const { host, name } = record
  if (host.kind !== 'aws') {
    throw refusal(name, 'A local installation is never reassigned to an AWS deployment.', retry)
  }
  const installation = pinned(record)
  if (installation === null) {
    throw refusal(name, 'No image is pinned, so the installation was never configured.', retry)
  }
  const assigned = links.findIndex(({ deployment }) => deployment.id === host.deployment)
  if (assigned < 1) {
    throw refusal(name, 'The assigned deployment is not an earlier deployment of the selected deployment’s volume chain.', retry)
  }
  requireSettled(configuration, name, retry)
  requireSettled(startupEvidence, name, retry)
  requireHandoffs(links, assigned, name, retry)
  if (!sameStorage(links[assigned], links[0])) {
    throw refusal(
      name,
      'The selected deployment does not hold the same Incus server identity, retained preseed, and ZFS pool as the assigned host.',
      retry,
    )
  }
  return installation
}

function requireMatching(
  observation: Observation,
  request: PlanRequest,
  installation: string,
  retry: string,
): void {
  if (observation.credentials === 'absent') {
    throw refusal(installation, 'The retained local credential set is absent, so the instance credentials cannot be compared.', retry)
  }
  const plan = planOf(observation, request)
  const changes: [boolean, string][] = [
    [plan.image.import || plan.image.alias || plan.image.replace !== null, 'the orchestrator image'],
    [plan.pin, 'the image pin'],
    [plan.checkout?.pin === true, 'the checkout restore point'],
    [plan.network, 'the managed network'],
    [plan.acl, 'the capsule network ACL'],
    [plan.volume, 'the PostgreSQL volume'],
    [plan.instance, 'the orchestrator instance'],
    [plan.credentials !== 'reuse', 'the local credential set'],
    [plan.deliver, 'the instance credentials, host bindings, and ingress configuration'],
  ]
  const pending = changes.filter(([needed]) => needed).map(([, label]) => label)
  if (pending.length > 0) {
    throw refusal(
      installation,
      `The target does not yet match the installation and would need: ${pending.join(', ')}. Reassignment never changes it.`,
      retry,
    )
  }
}

/**
 * Judges the retained evidence and then the live target, and returns the
 * validated installation. Nothing is created, repaired, or completed. The caller
 * holds the installation lock.
 */
export async function validateAssignment({
  directory,
  record,
  host,
  links,
  retry,
}: AssignmentCheck): Promise<InstallationState> {
  const installation = requireAssignable(
    record,
    await journal.read(directory, record, retry.inspect),
    await startup.read(directory, retry.inspect),
    await links(),
    retry.reassign,
  )
  const inputs = inputsOf(host, await rootOf(host.checkout, record.checkoutPath, retry.reassign))
  requireInputs(record, inputs, retry.reassign)
  await host.withIncus(async incus => {
    requireIncusExtensions(incus.extensions, retry.inspect)
    await incus.verifyLayout()
    const observation = await observe({
      inputs,
      retry,
      directory,
      installation,
      publicName: null,
      client: incus.client,
      sshKeygen: host.sshKeygen,
      checkout: host.checkout,
      checkoutCommit: installation.checkoutCommit,
      source: { kind: 'reference', selector: installation.imageFingerprint },
    })
    requireMatching(observation, { inputs, roster: null, retry }, record.name, retry.reassign)
  })
  return installation
}
