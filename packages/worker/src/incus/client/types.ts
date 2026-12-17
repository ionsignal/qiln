import type { Response } from 'undici'
import type { IncusOperation } from './schemas/response'

/**
 * Incus file push options shared between instance and storage file clients.
 */
export interface IncusFilePushOptions {
  uid?: number
  gid?: number
  mode?: string
  type?: 'file' | 'symlink' | 'directory'
  write?: 'overwrite' | 'append'
}

/**
 * Common options for project-scoped Incus requests.
 *
 * `signal` is primarily used internally to bind HTTP probes and reads to
 * transport-owned deadlines.
 */
export interface IncusRequestOptions {
  headers?: Record<string, string>
  etag?: string
  project?: string
  signal?: AbortSignal
}

/**
 * Options for JSON-encoded synchronous mutations.
 */
export interface IncusMutationOptions extends IncusRequestOptions {
  body?: unknown
}

/**
 * Options for JSON-encoded asynchronous Incus operations.
 *
 * The transport owns the request signal so one overall deadline covers both
 * submission and observation. `timeoutMs` replaces the default deadline.
 */
export interface IncusOperationOptions extends Omit<IncusMutationOptions, 'signal'> {
  timeoutMs?: number
}

/**
 * A synchronous completion carries no operation record. An asynchronous
 * completion carries the terminal operation positively observed by the
 * transport, including its operation-specific metadata.
 */
export type IncusOperationResult =
  | {
      kind: 'sync'
    }
  | {
      kind: 'async'
      operation: IncusOperation
    }

/**
 * Options for raw streaming reads.
 *
 * Raw read options intentionally contain no body. A read response remains
 * unconsumed and is owned by the caller.
 */
export type IncusRawReadOptions = IncusRequestOptions

/**
 * Options for raw byte mutations.
 *
 * The transport consumes and validates the Incus response envelope before the
 * mutation resolves. Callers never receive the consumed response.
 */
export interface IncusRawMutationOptions extends IncusRequestOptions {
  body?: Uint8Array | string
}

export interface IIncusTransport {
  /**
   * Performs a synchronous Incus read and returns validated response metadata.
   */
  read(path: string, method: string, options?: IncusRequestOptions): Promise<{ data: unknown; etag?: string }>

  /**
   * Performs a synchronous JSON mutation.
   *
   * The mutation resolves only after a successful synchronous Incus envelope
   * has been validated. Malformed, asynchronous, unreadable, or transport-
   * ambiguous responses are classified as uncertain provider outcomes.
   */
  mutate(path: string, method: string, options?: IncusMutationOptions): Promise<void>

  /**
   * Performs a raw Incus read used by streaming file operations.
   *
   * Successful responses remain unconsumed and are owned by the caller.
   */
  readRaw(path: string, method: string, options?: IncusRawReadOptions): Promise<Response>

  /**
   * Performs a raw byte mutation used by file operations.
   *
   * The response body is consumed and validated by the transport. This method
   * deliberately returns no Response.
   */
  mutateRaw(path: string, method: string, options?: IncusRawMutationOptions): Promise<void>

  /**
   * Performs a bounded asynchronous Incus operation.
   *
   * A timeout means the provider outcome is unknown unless a terminal provider
   * state was positively observed before the deadline.
   */
  operation(path: string, method: string, options?: IncusOperationOptions): Promise<IncusOperationResult>
}
