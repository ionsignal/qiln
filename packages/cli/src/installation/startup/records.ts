import { INSTALLER_SPEC } from '../spec'
import { isAppendOnly, isHistoryConsistent } from '../../journal/history'
import { InstallerError } from '../../diagnostic/error'
import { readRecord, recordAt, type ReadSpec } from '../../state/record'
import { currentUserId } from '../../state/user'
import { requireInstallationLock } from '../state'
import { actionsOf, evidenceSchema, type StartupEvidence } from './types'
import type { Dir } from '../../state/files'

function accepted(value: unknown): StartupEvidence | null {
  const parsed = evidenceSchema.safeParse(value)
  return parsed.success && isHistoryConsistent(parsed.data, actionsOf) ? parsed.data : null
}

function specOf(retry: string): ReadSpec<StartupEvidence> {
  return {
    file: INSTALLER_SPEC.state.startupFileName,
    limit: INSTALLER_SPEC.limits.startup,
    code: 'INSTALLATION_EVIDENCE_INVALID',
    owner: currentUserId(),
    retry,
    parse: accepted,
  }
}

export function blank(): StartupEvidence {
  return { version: INSTALLER_SPEC.evidenceVersion, authorizations: [], steps: [] }
}

export function read(directory: Dir, retry: string): Promise<StartupEvidence | null> {
  return readRecord(directory, specOf(retry))
}

export async function save(directory: Dir, evidence: StartupEvidence, retry: string): Promise<void> {
  await recordAt(directory, {
    ...specOf(retry),
    blank: blank(),
    check: (before, after) => {
      if (!isAppendOnly(before, after)) {
        throw new InstallerError({ code: 'INSTALLATION_EVIDENCE_INVALID', retry })
      }
    },
    guard: () => requireInstallationLock(directory, retry),
  }).save(evidence)
}
