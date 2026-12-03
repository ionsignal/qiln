import { INCUS_SPEC } from './spec'

export const INCUS_SUPPORT_RANGE = `${INCUS_SPEC.versions.minimum} up to, not including ${INCUS_SPEC.versions.maximumExclusive}`

/**
 * The leading dotted number of a Debian or kernel version, without an epoch. It
 * must end the version or precede a build suffix (`-` or `+`), so a prerelease
 * such as `7.7~rc1` is unreadable.
 */
function numbersOf(version: string): number[] | null {
  const match = /^(?:\d+:)?(\d+(?:\.\d+)*)(?=[-+]|$)/.exec(version)
  return match === null ? null : match[1].split('.').map(Number)
}

/**
 * Compares only the leading dotted number, so `1:6.0.4-0ubuntu1` and
 * `7.0.0-14-generic` are judged by `6.0.4` and `7.0.0`. An unreadable version
 * never meets a floor.
 */
export function atLeast(version: string, minimum: string): boolean {
  const actual = numbersOf(version)
  const floor = numbersOf(minimum)
  if (actual === null || floor === null) {
    return false
  }
  for (let index = 0; index < Math.max(actual.length, floor.length); index++) {
    const have = actual[index] ?? 0
    const need = floor[index] ?? 0
    if (have !== need) {
      return have > need
    }
  }
  return true
}

/**
 * The one Incus support policy: a package version or a running daemon version
 * within the supported range.
 */
export function isSupportedIncus(version: string): boolean {
  const { minimum, maximumExclusive } = INCUS_SPEC.versions
  return atLeast(version, minimum) && !atLeast(version, maximumExclusive)
}
