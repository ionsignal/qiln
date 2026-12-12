import { isErrorCode } from '../guards'
import { encodeRecord } from '../json'
import { InstallerError, type InstallerErrorCode } from '../diagnostic/error'
import { readChild, writeChild, type Dir } from './files'

/**
 * `parse` runs the schema and the cross-field checks, and null means invalid.
 */
export interface ReadSpec<T> {
  file: string
  limit: number
  code: InstallerErrorCode
  owner: number
  retry?: string | undefined
  parse(value: unknown): T | null
}

/**
 * `blank` is the record of an unstarted history, and null means that the owner
 * lacks the identity to start one. `check` is the owner's transition rule and
 * throws its own diagnostic. `guard` confirms the lock that covers every write.
 */
export interface RecordSpec<T> extends ReadSpec<T> {
  blank: T | null
  check(before: T, after: T): void
  guard(): Promise<void>
}

function invalid({ code, retry }: Pick<ReadSpec<unknown>, 'code' | 'retry'>): InstallerError {
  return new InstallerError({ code, retry })
}

/**
 * Lock-free. Null means no file, never a pristine state. Every other failure
 * fails closed with the owner's invalid-state diagnostic.
 */
export async function readRecord<T>(directory: Dir, spec: ReadSpec<T>): Promise<T | null> {
  try {
    const snapshot = await readChild(directory, spec.file, {
      owner: spec.owner,
      mode: 0o600,
      minSize: 1,
      maxSize: spec.limit,
    })
    const record = spec.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(snapshot.bytes)) as unknown)
    if (record !== null) {
      return record
    }
  } catch (error: unknown) {
    if (isErrorCode(error, 'ENOENT')) {
      return null
    }
  }
  throw invalid(spec)
}

/**
 * `write` creates without a transition rule, so the caller holds the lock.
 * `save` replaces only through the owner's transition rule, under its guard.
 */
export function recordAt<T>(directory: Dir, spec: RecordSpec<T>) {
  const parsed = (value: T): T => {
    const record = spec.parse(value)
    if (record === null) {
      throw invalid(spec)
    }
    return record
  }
  const put = async (record: T): Promise<void> => {
    const bytes = encodeRecord(record, spec.code, spec.limit)
    try {
      await writeChild(directory, spec.file, bytes, 0o600)
    } catch {
      throw invalid(spec)
    }
  }
  return {
    write: async (value: T): Promise<void> => await put(parsed(value)),
    save: async (value: T): Promise<void> => {
      await spec.guard()
      const next = parsed(value)
      const current = (await readRecord(directory, spec)) ?? spec.blank
      if (current === null) {
        throw invalid(spec)
      }
      spec.check(current, next)
      await put(next)
    },
  }
}
