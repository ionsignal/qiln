import { logger } from '@server/utils/logger'
import { createFastifyServer } from '@server/start'
import { loadEnvironmentConfig } from '@server/env'
import type { Server } from '@/types/config'

const shutdownTimeoutMs = 30_000

let server: Server | undefined
let shutdownPromise: Promise<void> | undefined

function shutdown(exitCode = 0): void {
  if (exitCode !== 0) {
    process.exitCode = exitCode
  }
  shutdownPromise ??= close()
}

async function close(): Promise<void> {
  logger.info('[Web] Application shutdown started')
  const timeout = setTimeout(() => {
    logger.error({ timeoutMs: shutdownTimeoutMs }, '[Web] Application shutdown timed out')
    process.exit(1)
  }, shutdownTimeoutMs)
  try {
    await initialization.catch(() => undefined)
    await server?.stop()
    logger.info('[Web] Application shutdown completed')
  } catch (error: unknown) {
    process.exitCode = 1
    logger.error({ err: error }, '[Web] Application shutdown failed')
  } finally {
    clearTimeout(timeout)
  }
  process.exit(process.exitCode ?? 0)
}

async function initialize(): Promise<void> {
  const config = await loadEnvironmentConfig()
  if (shutdownPromise) {
    return
  }
  server = await createFastifyServer(config)
  if (!shutdownPromise) {
    await server.start()
  }
}

process.on('SIGINT', () => shutdown())
process.on('SIGTERM', () => shutdown())

const initialization = initialize()
void initialization.catch((error: unknown) => {
  logger.error({ err: error }, '[Web] Application startup failed')
  shutdown(1)
})
