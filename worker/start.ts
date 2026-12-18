import { QilnWorkerRuntime, type WorkerRuntimeConfig } from '@qiln/worker/server'
import { createDatabase } from './db'

export interface WorkerService {
  start(): Promise<void>
  stop(): Promise<void>
}

/**
 * Return the service before starting it. A signal during boot must reach
 * runtime.stop() without waiting for the startup promise to settle.
 */
export async function createWorker(config: WorkerRuntimeConfig, onFatal: (error: Error) => never): Promise<WorkerService> {
  const database = createDatabase(config.database.url)
  try {
    const runtime = new QilnWorkerRuntime({
      persistence: database.persistence,
      config,
      onFatal,
    })
    let shutdown: Promise<void> | undefined
    return {
      start: () => runtime.start(),
      stop() {
        // A failed drain requires process termination, not normal pool teardown.
        shutdown ??= runtime.stop().then(() => database.close())
        return shutdown
      },
    }
  } catch (error: unknown) {
    await database.close()
    throw error
  }
}
