import { readdir, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { InstallerError } from '../../diagnostic/error'
import type { Dir } from '../../state/files'
import { runProcess, type ProcessOptions } from '../../transport/process'
import { TOOL_SPEC } from './spec'
import * as state from './state'

const PKGUTIL = '/usr/sbin/pkgutil'
const PAYLOAD = 'aws-cli'
const SIGNER = new RegExp(`^\\s+1\\. Developer ID Installer: .+ \\(${TOOL_SPEC.signerTeamId}\\)\\s*$`, 'm')
const NOTARIZED = /^\s*Notarization: trusted by the Apple notary service\s*$/m

async function verifySignature(archive: string, options: ProcessOptions): Promise<void> {
  const { stdout } = await runProcess(PKGUTIL, ['--check-signature', archive], options)
  if (!SIGNER.test(stdout) || !NOTARIZED.test(stdout)) {
    throw new InstallerError({
      code: 'AWS_TOOL_VERIFICATION_FAILED',
      facts: [['Observed', 'The package signer or notarization does not match the pinned release.']],
    })
  }
}

export async function setupPkg(target: Dir, workspace: Dir, archive: string, options: ProcessOptions): Promise<void> {
  await verifySignature(archive, options)
  const expanded = workspace.child('expanded')
  await runProcess(PKGUTIL, ['--expand-full', archive, expanded], options)
  const payload = join(expanded, 'aws-cli.pkg/Payload')
  const names = await readdir(payload)
  if (names.length !== 1 || names[0] !== PAYLOAD) {
    throw new InstallerError({
      code: 'AWS_TOOL_PAYLOAD_INVALID',
    })
  }
  await state.tree(payload, [])
  await rename(join(payload, PAYLOAD), target.child(PAYLOAD))
  await target.sync()
}
