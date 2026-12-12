import { basename, dirname } from 'node:path'
import { AWS_SPEC } from '../spec'
import { userId } from '../host'
import { encodeRecord } from '../../json'
import { accept } from '../primitives'
import { requireOperationLock } from '../root'
import { requireTransition } from './transitions'
import { pendingSchema, type Pending } from './types'
import { invalidPermission } from '../permission/invalid'
import { openChildDir, openDir, writeChild, type Dir } from '../../state/files'
import * as connections from '../connections'
import type { AwsConnection } from '../types'

export function parse(value: unknown): Pending {
  return accept(pendingSchema, value) ?? invalidPermission()
}

export function copy(record: Pending): Pending {
  return parse(structuredClone(record))
}

export async function read(directory: Dir): Promise<Pending | null> {
  return await connections.pending(directory)
}

export async function requireLock(directory: Dir, expectedPid = process.pid): Promise<void> {
  if (
    !Number.isSafeInteger(expectedPid) ||
    expectedPid <= 0 ||
    basename(dirname(directory.path)) !== AWS_SPEC.state.connections
  ) {
    return invalidPermission()
  }
  const root = await openDir(dirname(dirname(directory.path)), {
    owner: userId(),
    mode: 0o700,
  })
  await requireOperationLock(root, expectedPid)
}

export async function write(directory: Dir, record: Pending): Promise<void> {
  await writeChild(
    directory,
    AWS_SPEC.state.pending,
    encodeRecord(parse(record), 'AWS_PERMISSION_STATE_INVALID', AWS_SPEC.limits.record),
    0o600,
  )
}

export async function save(directory: Dir, record: Pending): Promise<void> {
  await requireLock(directory)
  const current = await read(directory)
  const updated = parse(record)
  if (!current) {
    return invalidPermission()
  }
  requireTransition(current, updated)
  await write(directory, updated)
}

export async function childContext(): Promise<{
  record: Pending
  connection: AwsConnection | null
}> {
  const home = process.env.HOME
  if (!home || basename(home) !== AWS_SPEC.state.auth || basename(dirname(home)) !== AWS_SPEC.state.root) {
    return invalidPermission()
  }
  const directory = await openDir(dirname(dirname(home)), {
    owner: userId(),
    mode: 0o700,
  })
  await requireLock(directory, process.ppid)
  await connections.inspect(directory)
  const record = await read(directory)
  if (!record || record.cleanup !== 'pending') {
    return invalidPermission()
  }
  const root = await openChildDir(directory, AWS_SPEC.state.root, {
    owner: userId(),
    mode: 0o700,
  })
  await openChildDir(root, AWS_SPEC.state.auth, {
    owner: userId(),
    mode: 0o700,
  })
  return {
    record,
    connection: await connections.read(directory, record.name),
  }
}
