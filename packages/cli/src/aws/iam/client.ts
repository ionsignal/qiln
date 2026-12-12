import { AWS_SPEC } from '../spec'
import { collect, deadline, poll } from '../bounded'
import { operatorTags } from '../operator'
import { InstallerError, type InstallerErrorCode } from '../../diagnostic/error'
import { isRecord } from '../../guards'
import type { IAMClient, Tag } from '@aws-sdk/client-iam'
import type { Target } from './types'

const PAGES = {
  maxPages: AWS_SPEC.iam.maximumPages,
  code: 'AWS_BOOTSTRAP_INSPECTION_FAILED',
} as const

const VERIFICATION = {
  ...AWS_SPEC.iam.verification,
  code: 'AWS_BOOTSTRAP_VERIFICATION_FAILED',
} as const

export interface Call {
  abortSignal: AbortSignal
}

type Send<T> = (client: IAMClient, call: Call) => Promise<T>

interface Paged {
  IsTruncated?: boolean
  Marker?: string
}

export function fail(code: InstallerErrorCode): never {
  throw new InstallerError({ code })
}

function missing(error: unknown): boolean {
  return isRecord(error) && error.name === 'NoSuchEntityException'
}

export function ownerTags(target: Target) {
  return operatorTags(target.accountId, target.connection, target.creationId)
}

/**
 * The tags must be exactly Qiln's ownership tags. While IAM propagates a
 * change, fewer tags than expected is not yet a conflict.
 */
export function checkTags(actual: readonly Tag[], target: Target, propagating: boolean): boolean {
  const expected = ownerTags(target)
  if (
    actual.some(tag => !expected.some(entry => tag.Key === entry.Key && tag.Value === entry.Value)) ||
    new Set(actual.map(tag => tag.Key)).size !== actual.length
  ) {
    return fail('AWS_BOOTSTRAP_OWNERSHIP_INVALID')
  }
  if (actual.length !== expected.length) {
    return propagating ? false : fail('AWS_BOOTSTRAP_OWNERSHIP_INVALID')
  }
  return true
}

/**
 * Thin IAM boundary. Every call is a single attempt bounded by the request
 * deadline and the child's own deadline; mutations are never retried.
 */
export class Iam {
  constructor(
    private readonly client: IAMClient,
    private readonly signal: AbortSignal,
  ) {}

  public send<T>(send: Send<T>, signal?: AbortSignal): Promise<T> {
    return send(this.client, { abortSignal: deadline(AWS_SPEC.requestTimeoutMs, this.signal, signal) })
  }

  /**
   * Undefined when IAM reports that the entity does not exist.
   */
  public async find<T>(send: Send<T>, signal?: AbortSignal): Promise<T | undefined> {
    try {
      return await this.send(send, signal)
    } catch (error: unknown) {
      if (missing(error)) {
        return undefined
      }
      throw error
    }
  }

  /**
   * Every item of a bounded listing. A response without its list is a failure.
   */
  public list<R extends Paged, T>(
    request: (client: IAMClient, call: Call, marker?: string) => Promise<R>,
    items: (response: R) => readonly T[] | undefined,
    signal?: AbortSignal,
  ): Promise<T[]> {
    return collect(async marker => {
      const response = await this.send((client, call) => request(client, call, marker), signal)
      return {
        items: items(response) ?? fail('AWS_BOOTSTRAP_INSPECTION_FAILED'),
        truncated: response.IsTruncated,
        marker: response.Marker,
      }
    }, PAGES)
  }

  public verify(read: (signal: AbortSignal) => Promise<boolean>): Promise<void> {
    return poll(read, VERIFICATION)
  }
}
