import type { Architecture } from '../architecture'
import type { Layout } from './layout'

/**
 * One TCP port on the host and the orchestrator port it forwards to.
 */
export interface PublishedPort {
  host: number
  guest: number
}

/**
 * The host address and the TCP ports that the orchestrator publishes through
 * proxy devices. With `nat` the orchestrator sees real client addresses, but a
 * loopback address cannot be forwarded that way and needs `nat` off.
 */
export interface Publish {
  address: string
  nat: boolean
  ports: readonly PublishedPort[]
}

/**
 * Everything that varies between installations of the same workflow. The
 * checkout is the canonical path on the target, mounted writable at the
 * orchestrator's source path.
 */
export interface InstallationInputs {
  architecture: Architecture
  layout: Layout
  sourceRoot: string
  publish: Publish
}

/**
 * The one place that assembles inputs from a validated host and its checkout root.
 */
export function inputsOf(host: Omit<InstallationInputs, 'sourceRoot'>, sourceRoot: string): InstallationInputs {
  return {
    architecture: host.architecture,
    layout: host.layout,
    publish: host.publish,
    sourceRoot,
  }
}
