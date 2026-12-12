import { INSTALLER_SPEC } from '../spec'
import { requireInstallationLock } from '../state'
import { sameJson } from '../../json'
import { stateOf } from '../../journal/step'
import { currentUserId } from '../../state/user'
import { InstallerError } from '../../diagnostic/error'
import { actionsOf, evidenceSchema, type ConfigureEvidence } from './types'
import { isAppendOnly, isHistoryConsistent } from '../../journal/history'
import { readRecord, recordAt, type ReadSpec } from '../../state/record'
import { sameHost, type InstallationRecord } from '../records'
import type { Dir } from '../../state/files'

function invalid(retry: string): never {
  throw new InstallerError({
    code: 'INSTALLATION_EVIDENCE_INVALID',
    retry,
  })
}

function isConsistent(evidence: ConfigureEvidence, record: InstallationRecord): boolean {
  const { authorizations, operations, steps } = evidence
  const hosts = [record.host, ...record.history.map(entry => entry.host)]
  return (
    authorizations.every(({ host }) => hosts.some(known => sameHost(known, host))) &&
    new Set(operations.map(operation => operation.step)).size === operations.length &&
    operations.every(operation => steps.some(step => step.id === operation.step)) &&
    isHistoryConsistent(evidence, actionsOf)
  )
}

function accepted(value: unknown, record: InstallationRecord): ConfigureEvidence | null {
  const parsed = evidenceSchema.safeParse(value)
  return parsed.success && isConsistent(parsed.data, record) ? parsed.data : null
}

function specOf(record: InstallationRecord, retry: string): ReadSpec<ConfigureEvidence> {
  return {
    file: INSTALLER_SPEC.state.configureFileName,
    limit: INSTALLER_SPEC.limits.evidence,
    code: 'INSTALLATION_EVIDENCE_INVALID',
    owner: currentUserId(),
    retry,
    parse: value => accepted(value, record),
  }
}

function operationRecorded(before: ConfigureEvidence, after: ConfigureEvidence): boolean {
  const added = after.operations.length - before.operations.length
  if (added === 0) {
    return sameJson(before.operations, after.operations)
  }
  const step = after.steps.at(-1)
  return (
    added === 1 &&
    sameJson(before.operations, after.operations.slice(0, -1)) &&
    after.steps.length === before.steps.length &&
    step !== undefined &&
    after.operations.at(-1)?.step === step.id &&
    stateOf(step) === 'open'
  )
}

function requireTransition(
  before: ConfigureEvidence,
  after: ConfigureEvidence,
  record: InstallationRecord,
  retry: string,
): void {
  const added = after.authorizations.slice(before.authorizations.length)
  if (
    !isAppendOnly(before, after) ||
    !operationRecorded(before, after) ||
    !added.every(({ host }) => sameHost(host, record.host))
  ) {
    invalid(retry)
  }
}

export function blank(): ConfigureEvidence {
  return {
    version: INSTALLER_SPEC.evidenceVersion,
    authorizations: [],
    steps: [],
    operations: [],
  }
}

export function read(directory: Dir, record: InstallationRecord, retry: string): Promise<ConfigureEvidence | null> {
  return readRecord(directory, specOf(record, retry))
}

export async function save(
  directory: Dir,
  record: InstallationRecord,
  evidence: ConfigureEvidence,
  retry: string,
): Promise<void> {
  await recordAt(directory, {
    ...specOf(record, retry),
    blank: blank(),
    check: (before, after) => requireTransition(before, after, record, retry),
    guard: () => requireInstallationLock(directory, retry),
  }).save(evidence)
}
