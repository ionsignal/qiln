import { spawn } from 'node:child_process'
import { basename, isAbsolute } from 'node:path'
import { AWS_SPEC } from '../spec'
import { executionFailure } from '../errors'
import { InstallerError } from '../../diagnostic/error'
import { runProcess } from '../../transport/process'
import { interruptedBySignal, SupervisedProcessError, supervise } from '../../transport/subprocess/supervise'
import type { Session } from './session'
import type { LoginFlow } from '../types'

export interface AwsCli {
  executable: string
  version: string
}

export interface AwsCliInspection {
  executable: string
  version: string | null
  compatible: boolean
}

export interface AwsCliInspectionOptions {
  environment: NodeJS.ProcessEnv
  signal?: AbortSignal
}

export async function inspect(executable: string, options: AwsCliInspectionOptions): Promise<AwsCliInspection> {
  const result = await runProcess(executable, ['--version'], {
    environment: options.environment,
    signal: options.signal,
    timeoutMs: 15_000,
    maxOutputBytes: 16_384,
    failOnExit: true,
  })
  const version =
    /^aws-cli\/([0-9]+\.[0-9]+\.[0-9]+)(?:\s|$)/.exec(`${result.stdout}\n${result.stderr}`.trim())?.[1] ?? null
  return {
    executable,
    version,
    compatible: version === AWS_SPEC.cliVersion,
  }
}

export async function login(cli: AwsCli, session: Session, flow: LoginFlow, signal: AbortSignal): Promise<void> {
  if (!isAbsolute(cli.executable)) {
    throw new RangeError('Interactive processes require an absolute executable path.')
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new InstallerError({
      code: 'INTERACTIVE_TERMINAL_REQUIRED',
      retry: 'qiln aws connect',
    })
  }
  if (signal.aborted) {
    throw new InstallerError({
      code: 'COMMAND_CANCELLED',
    })
  }
  const wasRaw = process.stdin.isRaw
  let restored = true
  try {
    const child = spawn(
      cli.executable,
      ['login', '--profile', AWS_SPEC.profile, '--region', session.region, ...(flow === 'remote' ? ['--remote'] : [])],
      {
        env: session.loginEnvironment(),
        shell: false,
        stdio: 'inherit',
      },
    )
    await supervise(child, {
      command: basename(cli.executable),
      signal,
      timeoutMs: AWS_SPEC.loginTimeoutMs,
      group: false,
      unrefUnconfirmed: true,
      classifyExit: interruptedBySignal,
    }).done
  } catch (error: unknown) {
    if (error instanceof SupervisedProcessError) {
      throw executionFailure(error, 'login')
    }
    throw error
  } finally {
    try {
      if (process.stdin.isTTY) {
        process.stdin.setRawMode(wasRaw)
      }
    } catch {
      restored = false
    }
  }
  if (!restored) {
    throw new InstallerError({
      code: 'AWS_LOGIN_FAILED',
      facts: [['Observed', 'The terminal input mode could not be restored after login completed.']],
      retry: 'qiln aws connect',
    })
  }
}
