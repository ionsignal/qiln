import { INCUS_SPEC } from './spec'
import { allocationsOf } from './idmap'
import { baselineSchema, type Baseline, type Observation, type PackageChange } from './types'

export { baselineSchema }
export type { Baseline }

type Software = Pick<Baseline, 'architecture' | 'packages'>

const PINNED_PATTERNS = INCUS_SPEC.software.pinned.map(glob => new RegExp(`^${glob.replaceAll('*', '.*')}$`))

/**
 * Whether a replacement host can reuse the recorded software. `missing` means
 * that nothing differs but a recorded pinned package is absent, which a restore
 * from the retained package files answers. Any other version, newer or older,
 * differs, because opening retained Incus state with another build can migrate
 * it irreversibly. No upgrade, downgrade, or architecture swap is offered.
 */
export type Comparison = { kind: 'match' } | { kind: 'missing' } | { kind: 'differs'; reasons: string[] }

export function isPinned(name: string): boolean {
  return PINNED_PATTERNS.some(pattern => pattern.test(name))
}

function byName(left: PackageChange, right: PackageChange): number {
  return left.name < right.name ? -1 : left.name > right.name ? 1 : 0
}

/**
 * Null means there is nothing to record: the installation is incomplete or a
 * subordinate-ID file was unreadable. A preserved open passes its retained
 * baseline so its ranges stay unchanged and extra ranges never ratchet into the
 * record.
 */
export function baselineOf(observation: Observation, retained: Baseline | null = null): Baseline | null {
  const parsed = baselineSchema.safeParse({
    architecture: observation.system.packageArchitecture,
    packages: [...observation.software].sort(byName),
    allocations: retained?.allocations ?? allocationsOf(observation),
  })
  return parsed.success ? parsed.data : null
}

export function compareSoftware(recorded: Software, observation: Observation): Comparison {
  const { packageArchitecture } = observation.system
  if (recorded.architecture !== packageArchitecture) {
    return {
      kind: 'differs',
      reasons: [`The host package architecture is ${packageArchitecture}, but ${recorded.architecture} was recorded.`],
    }
  }
  let missing = false
  const reasons: string[] = []
  for (const wanted of recorded.packages.filter(item => isPinned(item.name))) {
    const found = observation.software.find(item => item.name === wanted.name)
    if (found === undefined) {
      missing = true
    } else if (found.architecture !== wanted.architecture || found.version !== wanted.version) {
      reasons.push(`${wanted.name} ${found.version} is installed, but ${wanted.version} was recorded.`)
    }
  }
  if (reasons.length > 0) {
    return { kind: 'differs', reasons }
  }
  return missing ? { kind: 'missing' } : { kind: 'match' }
}
