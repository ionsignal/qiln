import type { EC2Client, Tag as ProviderTag } from '@aws-sdk/client-ec2'
import { AWS_SPEC } from '../../spec'
import { InstallerError } from '../../../diagnostic/error'
import {
  requiredTags,
  type Deployment,
  type ObservedResource,
  type ObservedState,
} from '../../deployment/types'
import type { Call, Ec2 } from '../client'
import type { Expected } from '../../deployment/observe/expect'
import type { Tag } from '../../deployment/layout'
import type { Kind } from '../../deployment/graph'

export type Of<K extends Kind> = Extract<Expected, { kind: K }>

export interface Candidate {
  kind: Kind
  id: string | undefined
  state: ObservedState
}

export const PAGES = {
  maxPages: AWS_SPEC.deployment.maximumPages,
  code: 'AWS_DEPLOYMENT_VERIFICATION_FAILED',
} as const

export function unverified(): never {
  throw new InstallerError({
    code: 'AWS_DEPLOYMENT_VERIFICATION_FAILED',
  })
}

export function listed<T>(items: readonly T[] | undefined, next: string | undefined): readonly T[] {
  return next === undefined ? (items ?? []) : unverified()
}

export function byId(name: string, wanted: readonly { id: string }[]) {
  return [{ Name: name, Values: wanted.map(item => item.id) }]
}

export function tagFilters(record: Deployment) {
  return requiredTags(record.binding.operator.arn, record.id).map(tag => ({
    Name: `tag:${tag.Key}`,
    Values: [tag.Value],
  }))
}

export function tagged(actual: readonly ProviderTag[] | undefined, expected: readonly Tag[]): boolean {
  return expected.every(tag => (actual ?? []).some(entry => entry.Key === tag.Key && entry.Value === tag.Value))
}

export function ofKind<K extends Kind>(expected: readonly Expected[], kind: K): Of<K>[] {
  return expected.filter((item): item is Of<K> => item.kind === kind)
}

/**
 * Absent optional fields are never read as success. A resource expected to be
 * gone is `present` while it exists at all, so deletion is only observed once
 * the provider stops listing it. `gone` marks listings that still appear but
 * are terminal, such as a terminated instance, and counts them as absent.
 */
export function judge<E extends { id: string; present: boolean }, T>(
  kind: Kind,
  wanted: readonly E[],
  found: readonly T[],
  idOf: (item: T) => string | undefined,
  fits: (expected: E, actual: T) => boolean,
  gone?: (actual: T) => boolean,
): ObservedResource[] {
  const byIdentity = new Map(found.map(item => [idOf(item), item] as const))
  return wanted.map((item): ObservedResource => {
    const actual = byIdentity.get(item.id)
    if (actual === undefined || gone?.(actual)) {
      return { kind, id: item.id, state: 'absent' }
    }
    return { kind, id: item.id, state: !item.present || fits(item, actual) ? 'present' : 'changed' }
  })
}

interface KindRead<E extends { id: string; present: boolean }, R, T> {
  kind: Kind
  wanted: readonly E[]
  signal?: AbortSignal | undefined
  send: (client: EC2Client, call: Call) => Promise<R>
  items: (response: R) => readonly T[]
  idOf: (item: T) => string | undefined
  fits: (expected: E, actual: T) => boolean
  gone?: (actual: T) => boolean
}

/**
 * One provider read judged against the expected records of one kind. With
 * nothing expected there is nothing to read.
 */
export async function readKind<E extends { id: string; present: boolean }, R, T>(
  ec2: Ec2,
  read: KindRead<E, R, T>,
): Promise<ObservedResource[]> {
  if (read.wanted.length === 0) {
    return []
  }
  const response = await ec2.read(read.send, read.signal)
  return judge(read.kind, read.wanted, read.items(response), read.idOf, read.fits, read.gone)
}
