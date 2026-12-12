/**
 * Each row pairs the names that Debian packages, Node, Incus, and AWS images use
 * for one native CPU architecture. Machine architecture (`uname -m`) uses the
 * Incus name.
 */
export const ARCHITECTURES = [
  { package: 'amd64', node: 'x64', incus: 'x86_64', aws: 'x86_64' },
  { package: 'arm64', node: 'arm64', incus: 'aarch64', aws: 'arm64' },
] as const

export type Architecture = (typeof ARCHITECTURES)[number]
export type PackageArchitecture = Architecture['package']

export const PACKAGE_ARCHITECTURES = ARCHITECTURES.map(row => row.package)
