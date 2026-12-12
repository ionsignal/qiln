import { diagnostic as awsDiagnostic, isCancellation } from './aws/errors'
import { CommanderError } from 'commander'
import { InstallerError, type InstallerErrorCode } from './diagnostic/error'
import { SupervisedProcessError, type FailureKind } from './transport/subprocess/supervise'
import { createProgram, parserFailure, type GlobalOptions } from './program'
import { Reporter, type OutputStream } from './terminal/reporter'

interface OutputChunk {
  text: string
  stream: OutputStream
}

const PREFLIGHT_CODES: Partial<Record<FailureKind, InstallerErrorCode>> = {
  start: 'PREFLIGHT_PROCESS_START_FAILED',
  timeout: 'PREFLIGHT_PROCESS_TIMEOUT',
  output: 'PREFLIGHT_PROCESS_OUTPUT_LIMIT_EXCEEDED',
}

function assertUnprivilegedInvocation(): void {
  if (typeof process.geteuid !== 'function' || typeof process.getuid !== 'function') {
    throw new InstallerError({
      code: 'UNSUPPORTED_PLATFORM',
      facts: [
        ['Observed', `Node platform '${process.platform}' does not expose process.getuid() and process.geteuid().`],
      ],
      retry: 'qiln --help',
    })
  }
  if (process.getuid() === 0 || process.geteuid() === 0) {
    throw new InstallerError({
      code: 'ROOT_EXECUTION_REFUSED',
      facts: [
        ['User ID', String(process.getuid())],
        ['Effective user ID', String(process.geteuid())],
      ],
      retry: 'qiln --help',
    })
  }
}

function rerun(area: string | undefined): string {
  return area === 'aws' ? 'qiln aws connect' : 'qiln installation --help'
}

function processFailure(error: SupervisedProcessError, area: string | undefined): InstallerError {
  if (area === 'aws') {
    return awsDiagnostic(error)
  }
  return new InstallerError({
    code: PREFLIGHT_CODES[error.kind] ?? 'INTERNAL_ERROR',
    facts: [['Command', error.command]],
    retry: rerun(area),
  })
}

export async function run(argumentsList: readonly string[]): Promise<number> {
  let reporter = new Reporter()
  let area: string | undefined
  const output: OutputChunk[] = []
  const program = createProgram(
    (title, tagline, color) => {
      area = title.split(' ')[0]
      reporter = new Reporter({ color })
      assertUnprivilegedInvocation()
      reporter.header(title, tagline)
      return reporter
    },
    {
      write(text, stream) {
        output.push({ text, stream })
      },
    },
  )
  try {
    await program.parseAsync([...argumentsList], {
      from: 'user',
    })
    return 0
  } catch (error: unknown) {
    if (area === undefined) {
      reporter = new Reporter({
        color: program.opts<GlobalOptions>().color,
      })
    }
    if (error instanceof CommanderError) {
      if (error.code === 'commander.helpDisplayed' || error.code === 'commander.help') {
        for (const chunk of output) {
          reporter.help(chunk.text, chunk.stream)
        }
        return error.exitCode
      }
      if (error.code === 'commander.version') {
        reporter.version(
          output
            .map(chunk => chunk.text)
            .join('')
            .trim(),
        )
        return error.exitCode
      }
      reporter.failure(parserFailure(error))
      return 1
    }
    reporter.failure(error instanceof SupervisedProcessError ? processFailure(error, area) : error)
    if (isCancellation(error)) {
      return 130
    }
    return 1
  }
}

async function main(): Promise<void> {
  process.exitCode = await run(process.argv.slice(2))
}

void main()
