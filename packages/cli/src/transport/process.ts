import { constants } from 'node:fs'
import { access, realpath, stat } from 'node:fs/promises'
import { basename, delimiter, isAbsolute, join } from 'node:path'
import { spawn, type ChildProcessByStdio } from 'node:child_process'
import { SupervisedProcessError, supervise } from './subprocess/supervise'
import type { Readable, Writable } from 'node:stream'

const DEFAULT_PROCESS_TIMEOUT_MS = 15_000
const DEFAULT_MAX_OUTPUT_BYTES = 1_048_576
const MAX_INPUT_BYTES = 1_048_576
const DEFAULT_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'

export interface ProcessResult {
  exitCode: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
}

export interface ProcessOptions {
  timeoutMs?: number
  maxOutputBytes?: number
  environment?: NodeJS.ProcessEnv
  signal?: AbortSignal
  cwd?: string
  input?: Uint8Array
  failOnExit?: boolean
  umask?: {
    shell: string
    mask: number
  }
}

function sanitizedEnvironment(): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH || DEFAULT_PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    LANG: 'C',
    LC_ALL: 'C',
    GIT_TERMINAL_PROMPT: '0',
  }
}

export async function findExecutable(command: string): Promise<string | null> {
  if (command === '' || command.includes('/') || command.includes('\0')) {
    throw new RangeError('Executable names must be non-empty base names.')
  }
  const pathValue = process.env.PATH || DEFAULT_PATH
  for (const pathEntry of pathValue.split(delimiter)) {
    if (pathEntry === '' || !isAbsolute(pathEntry)) {
      continue
    }
    const candidate = join(pathEntry, command)
    try {
      const executable = await realpath(candidate)
      if (!(await stat(executable)).isFile()) {
        continue
      }
      await access(executable, constants.X_OK)
      return executable
    } catch {
      continue
    }
  }
  return null
}

/**
 * Every process is supervised and leads its own Unix process group, so a
 * timeout, an output overflow, or a cancellation terminates it and confirms that
 * termination. A group is not containment: descendants that escape it, and work
 * delegated to operating-system services, are not owned. Without `input`, stdin
 * is ignored. Otherwise exactly those bytes are written and stdin is closed.
 */
export async function runProcess(
  executable: string,
  argumentsList: readonly string[],
  options: ProcessOptions = {},
): Promise<ProcessResult> {
  const { timeoutMs = DEFAULT_PROCESS_TIMEOUT_MS, maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES, umask, input } = options
  if (!isAbsolute(executable) || (process.platform !== 'linux' && process.platform !== 'darwin')) {
    throw new RangeError('Processes require an absolute executable path on Linux or macOS.')
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError('Process timeout must be a positive safe integer.')
  }
  if (!Number.isSafeInteger(maxOutputBytes) || maxOutputBytes <= 0) {
    throw new RangeError('Process output limit must be a positive safe integer.')
  }
  if (input !== undefined && input.byteLength > MAX_INPUT_BYTES) {
    throw new RangeError('Process input exceeds the supported size.')
  }
  if (
    umask !== undefined &&
    (!isAbsolute(umask.shell) || !Number.isSafeInteger(umask.mask) || umask.mask < 0 || umask.mask > 0o777)
  ) {
    throw new RangeError('Process umasks require an absolute shell path and an integer mask between 0000 and 0777.')
  }
  const command = basename(executable) || 'local command'
  if (options.signal?.aborted) {
    throw new SupervisedProcessError('cancelled', command, true)
  }
  const spawnArguments =
    umask === undefined
      ? [...argumentsList]
      : [
          '-c',
          'umask "$1" && shift && exec "$@"',
          command,
          umask.mask.toString(8).padStart(4, '0'),
          executable,
          ...argumentsList,
        ]
  const child = spawn(umask?.shell ?? executable, spawnArguments, {
    cwd: options.cwd,
    env: { ...(options.environment ?? sanitizedEnvironment()) },
    detached: true,
    shell: false,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  }) as ChildProcessByStdio<Writable | null, Readable, Readable>
  const { done, fail } = supervise(child, {
    command,
    timeoutMs,
    group: true,
    signal: options.signal,
    failOnExit: options.failOnExit ?? false,
  })
  const stdout: Buffer[] = []
  const stderr: Buffer[] = []
  let outputBytes = 0
  const append = (chunks: Buffer[], chunk: Buffer) => {
    if (outputBytes > maxOutputBytes) {
      return
    }
    outputBytes += chunk.byteLength
    if (outputBytes > maxOutputBytes) {
      fail('output')
      return
    }
    chunks.push(Buffer.from(chunk))
  }
  child.stdout.on('data', (chunk: Buffer) => append(stdout, chunk))
  child.stderr.on('data', (chunk: Buffer) => append(stderr, chunk))
  child.stdin?.on('error', () => fail('protocol'))
  child.stdin?.end(input)
  try {
    const exit = await done
    return {
      exitCode: exit.exitCode,
      signal: exit.signal,
      stdout: Buffer.concat(stdout).toString('utf8'),
      stderr: Buffer.concat(stderr).toString('utf8'),
    }
  } finally {
    child.stdin?.destroy()
    child.stdout.destroy()
    child.stderr.destroy()
  }
}
