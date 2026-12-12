import type { Retry } from '../retry'
import type { Layout } from '../layout'
import type { HostBinding } from '../records'
import type { Publish } from '../types'
import type { Window } from '../registration/cert'
import type { Subject } from '../registration/plan'
import type { StepOutcome } from '../../host/step'
import type { Architecture } from '../../architecture'
import type { RegistrationRecord } from '../registration/records'
import type { Reporter } from '../../terminal/reporter'
import type { IncusClient } from '../../transport/incus/client'
import type { DeploymentSelector } from '../../aws/deployment/volume/alias'

export type InstallationSelector = { kind: 'local' } | DeploymentSelector

export interface IncusAccess {
  client: IncusClient
  extensions: readonly string[]
  verifyLayout(): Promise<void>
}

export type CheckoutAccess =
  | { kind: 'operator'; root(path: string): Promise<string> }
  | {
      kind: 'managed'
      path: string
      head(): Promise<string | null>
      resolve(): Promise<string>
      materialize(commit: string): Promise<StepOutcome>
    }

export interface RegistrationAccess {
  service: string
  subject: Subject
  register(signal: AbortSignal): Promise<Pick<RegistrationRecord, 'label' | 'zone' | 'address'>>
  issue(csr: string, signal: AbortSignal): Promise<Window & { chain: string }>
}

export interface HostAccess {
  binding: HostBinding
  architecture: Architecture
  layout: Layout
  publish: Publish | null
  registration: RegistrationAccess | null
  sshKeygen: string
  checkout: CheckoutAccess
  withIncus<T>(use: (incus: IncusAccess) => Promise<T>): Promise<T>
}

export interface InstallationTarget {
  name: string
  retry: Retry
  signal: AbortSignal
  withHost<T>(reporter: Reporter, retry: string, use: (host: HostAccess) => Promise<T>): Promise<T>
}
