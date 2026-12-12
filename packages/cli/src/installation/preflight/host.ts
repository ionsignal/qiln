import nodeOs from 'node:os'
import { readFile } from 'node:fs/promises'
import { INSTALLER_SPEC } from '../spec'
import { REQUIRED_PACKAGES } from '../../host/incus/spec'
import { INCUS_SUPPORT_RANGE, isSupportedIncus } from '../../host/incus/version'
import { parseOsRelease } from '../../host/parse'
import { requireSupportedRelease } from '../host'
import { InstallerError } from '../../diagnostic/error'
import { findExecutable, runProcess } from '../../transport/process'
import { architectureOf } from '../architecture'
import type { Architecture } from '../../architecture'

type Tool = (typeof INSTALLER_SPEC.tools)[number]

export type RequiredTool = Tool['name']

export interface HostPreflight {
  distributionId: string
  distributionVersion: string
  kernelRelease: string
  architecture: Architecture
  incusPackageName: string
  incusPackageVersion: string
  commandPaths: Record<RequiredTool, string>
}

interface InstalledPackage {
  name: string
  version: string
}

const tools = {
  async require(tool: Tool, retry: string): Promise<string> {
    const executable = await findExecutable(tool.name)
    if (executable) {
      return executable
    }
    throw new InstallerError({
      code: 'MISSING_HOST_TOOL',
      facts: [
        ['Tool', tool.name],
        ['Package', tool.packageName],
      ],
      retry,
    })
  },

  async all(retry: string): Promise<Record<RequiredTool, string>> {
    const paths = {} as Record<RequiredTool, string>
    for (const tool of INSTALLER_SPEC.tools) {
      paths[tool.name] = await tools.require(tool, retry)
    }
    return paths
  },
}

/**
 * Locates one declared tool on the operator's machine, so a target that needs
 * only some of the tools does not require the rest.
 */
export async function requireTool(name: RequiredTool, retry: string): Promise<string> {
  const tool = INSTALLER_SPEC.tools.find(item => item.name === name)
  if (tool === undefined) {
    throw new RangeError(`'${name}' is not a declared required tool.`)
  }
  return await tools.require(tool, retry)
}

function packageQueryFailure(observed: string, retry: string): InstallerError {
  return new InstallerError({
    code: 'PACKAGE_QUERY_FAILED',
    facts: [['Observed', observed]],
    retry,
  })
}

const deb = {
  /**
   * Selection, state, and error flag are separate dpkg fields. A hold is an
   * operator choice, not an incomplete installation, so it is accepted beside a
   * normal install selection. Null means the package is genuinely absent. Any
   * other state is refused instead of being reported as missing.
   */
  async installed(dpkgQuery: string, name: string, retry: string): Promise<InstalledPackage | null> {
    const result = await runProcess(dpkgQuery, [
      '-W',
      '-f=${binary:Package}\t${db:Status-Want}\t${db:Status-Status}\t${db:Status-Eflag}\t${Version}\n',
      name,
    ])
    if (result.exitCode === 1) {
      return null
    }
    if (result.exitCode !== 0) {
      throw packageQueryFailure(
        `dpkg-query returned exit code ${result.exitCode ?? 'unknown'} while inspecting '${name}'.`,
        retry,
      )
    }
    const [record, ...extra] = result.stdout.trim().split('\n')
    const fields = record.split('\t')
    if (extra.length > 0 || fields.length !== 5) {
      throw packageQueryFailure(`dpkg-query returned an unrecognized record while inspecting '${name}'.`, retry)
    }
    const [packageName, selection, state, flag, version] = fields
    if (state === 'not-installed' || state === 'config-files') {
      return null
    }
    const usable =
      state === 'installed' && flag === 'ok' && (selection === 'install' || selection === 'hold') && version !== ''
    if (!usable) {
      throw packageQueryFailure(
        `Package '${name}' reports selection '${selection}', state '${state}', and error flag '${flag}'.`,
        retry,
      )
    }
    return {
      name: packageName,
      version,
    }
  },

  /**
   * Every required Incus package must be installed within the supported range.
   * Other Incus packages, such as the meta-package or the web UI, are ignored.
   * Returns the daemon package, which the requirements list first.
   */
  async incus(dpkgQuery: string, retry: string): Promise<InstalledPackage> {
    const installed: InstalledPackage[] = []
    for (const name of REQUIRED_PACKAGES) {
      const found = await deb.installed(dpkgQuery, name, retry)
      if (found === null) {
        throw new InstallerError({
          code: 'INCUS_PACKAGE_MISSING',
          facts: [['Observed', `The '${name}' package is not installed according to dpkg.`]],
          retry,
        })
      }
      if (!isSupportedIncus(found.version)) {
        throw new InstallerError({
          code: 'UNSUPPORTED_INCUS_PACKAGE_VERSION',
          facts: [
            ['Observed', `${found.name}=${found.version}`],
            ['Supported', INCUS_SUPPORT_RANGE],
          ],
          retry,
        })
      }
      installed.push(found)
    }
    return installed[0]
  },
}

export async function validateHostPreflight(retry: string): Promise<HostPreflight> {
  if (process.platform !== 'linux') {
    throw new InstallerError({
      code: 'UNSUPPORTED_HOST_PLATFORM',
      facts: [['Observed', `Node reports platform '${process.platform}'.`]],
      retry,
    })
  }
  const content = await readFile('/etc/os-release', 'utf8').catch(() => null)
  const release = content === null ? null : parseOsRelease(content)
  if (release === null) {
    throw new InstallerError({
      code: 'HOST_RELEASE_UNAVAILABLE',
      facts: [
        ['Observed', '/etc/os-release could not be read or contains malformed required ID or VERSION_ID fields.'],
      ],
      retry,
    })
  }
  const distributionId = release.id.toLowerCase()
  const distributionVersion = release.versionId
  const kernelRelease = nodeOs.release()
  requireSupportedRelease({ distributionId, distributionVersion, kernelRelease }, retry)
  const commandPaths = await tools.all(retry)
  const packageArchitecture = await runProcess(commandPaths.dpkg, ['--print-architecture'])
  const architecture = architectureOf(
    {
      packageArchitecture: packageArchitecture.stdout.trim(),
      machine: nodeOs.machine(),
      node: process.arch,
    },
    retry,
  )
  const incusPackage = await deb.incus(commandPaths['dpkg-query'], retry)
  return {
    distributionId,
    distributionVersion,
    kernelRelease,
    architecture,
    incusPackageName: incusPackage.name,
    incusPackageVersion: incusPackage.version,
    commandPaths,
  }
}
