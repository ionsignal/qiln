export type Requirement = readonly [passed: boolean, message: string]

/**
 * Collects the reasons of failed requirements, so one run reports everything
 * that blocks.
 */
export function expecter(reasons: string[]): (passed: boolean, reason: string) => void {
  return (passed, reason) => {
    if (!passed) {
      reasons.push(reason)
    }
  }
}

export function unmet(requirements: readonly Requirement[]): string[] {
  return requirements.flatMap(([passed, message]) => (passed ? [] : [message]))
}
