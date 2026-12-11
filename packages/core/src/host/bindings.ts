import { readFile } from 'node:fs/promises'
import { HostBindingsSchema, type HostBindings } from '../schemas/capsule/placement'

/**
 * Reads the host bindings file delivered by the installer. Errors name field
 * paths, never values.
 */
export async function readHostBindings(path: string): Promise<HostBindings> {
  const result = HostBindingsSchema.safeParse(JSON.parse(await readFile(path, 'utf8')))
  if (!result.success) {
    const issues = result.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`)
    throw new Error(`Host bindings file '${path}' is invalid. ${issues.join('; ')}`)
  }
  return result.data
}
