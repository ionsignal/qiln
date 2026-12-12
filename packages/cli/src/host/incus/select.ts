import { INCUS_SUPPORT_RANGE, isSupportedIncus } from './version'
import { REQUIRED_PACKAGES } from './spec'
import { candidateOf, installedPins } from './verify'
import type { PackageArchitecture } from '../../architecture'
import type { Observation, PackageChange } from './types'

export type Selection = { pins: PackageChange[] } | { reasons: string[] }

export function versionOf(pins: readonly PackageChange[]): string | null {
  const [first, ...rest] = pins.filter(pin => REQUIRED_PACKAGES.includes(pin.name))
  return first !== undefined && rest.every(pin => pin.version === first.version) ? first.version : null
}

export function selectPins(observation: Observation, architecture: PackageArchitecture): Selection {
  const installed = installedPins(observation)
  if (installed.length === REQUIRED_PACKAGES.length) {
    const version = versionOf(installed)
    return version !== null && isSupportedIncus(version) && installed.every(pin => pin.architecture === architecture)
      ? { pins: installed }
      : {
          reasons: [
            `The installed Incus packages do not share one version within ${INCUS_SUPPORT_RANGE} for ${architecture}. Qiln never upgrades, downgrades, or swaps package architectures.`,
          ],
        }
  }
  const [version, ...others] = REQUIRED_PACKAGES.map(name => candidateOf(observation, name))
  if (version === undefined || others.some(other => other !== version) || !isSupportedIncus(version)) {
    return {
      reasons: [
        `APT does not offer one Incus build from the approved repository for both required packages within ${INCUS_SUPPORT_RANGE}. No other build is substituted.`,
      ],
    }
  }
  return { pins: REQUIRED_PACKAGES.map(name => ({ name, version, architecture })) }
}
