import { execFile } from 'node:child_process'
import { writeSync } from 'node:fs'
import { promisify } from 'node:util'
import { loadWorkerConfig } from './config'
import { createWorker, type WorkerService } from './start'

const notify = promisify(execFile)
const processShutdownTimeoutMs = 90_000

let service: WorkerService | undefined
let shutdown: Promise<void> | undefined

function fatal(error: unknown): never {
  try {
    const message = error instanceof Error ? error.message : 'Unexpected process failure.'
    writeSync(2, `[Worker] Fatal: ${message}\n`)
  } finally {
    process.exit(1)
  }
}

async function initialize(): Promise<void> {
  const config = await loadWorkerConfig()
  if (shutdown) {
    return
  }
  service = await createWorker(config, fatal)
  if (shutdown) {
    return
  }
  await service.start()
  if (!shutdown && process.env.NOTIFY_SOCKET) {
    await notify('/usr/bin/systemd-notify', ['--ready'], { timeout: 5_000 })
  }
}

async function close(): Promise<void> {
  const timer = setTimeout(() => fatal(new Error('Worker process shutdown timed out.')), processShutdownTimeoutMs)
  try {
    if (!service) {
      await initialization.catch(() => undefined)
    }
    await service?.stop()
  } catch (error: unknown) {
    fatal(error)
  }
  clearTimeout(timer)
  process.exit(process.exitCode ?? 0)
}

function stop(): void {
  shutdown ??= close()
}

process.on('SIGINT', stop)
process.on('SIGTERM', stop)
process.on('uncaughtException', fatal)
process.on('unhandledRejection', fatal)

const initialization = initialize()
void initialization.catch((error: unknown) => {
  process.exitCode = 1
  console.error('[Worker] Startup failed:', error instanceof Error ? error.message : 'Unknown failure.')
  stop()
})
