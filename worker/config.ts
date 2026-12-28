import path from 'node:path'
import { z } from 'zod'
import { parseWorkerCredential, readCredentialSource, readHostBindings } from '@qiln/core/server'
import type { WorkerRuntimeConfig } from '@qiln/worker/server'

const required = z.string().trim().min(1)
const duration = z.string().regex(/^[0-9]+$/).transform(Number).pipe(z.int().positive().max(2_147_483_647))
const environment = z.object({
  DATABASE_URL: required,
  NATS_SERVERS: required.default('nats://127.0.0.1:4222').transform(value => value.split(',')).pipe(z.array(required)),
  QILN_HOST_BINDINGS_PATH: required,
  QILN_WORKER_CREDENTIAL_PATH: required.optional(),
  QILN_CATALOG_PATH: required.default('catalog'),
  INCUS_ENDPOINT: required.default('unix:///run/qiln-incus.sock'),
  INCUS_PROJECT: required.default('default'),
  INCUS_REJECT_UNAUTHORIZED: z.enum(['true', 'false']).default('true'),
  QILN_CADDY_ENDPOINT: required.default('unix:///run/qiln-caddy/admin.sock'),
  QILN_CADDY_SERVER: required.default('qiln'),
  QILN_CADDY_FALLBACK_ID: required.default('qiln-route-fallback-experimental'),
  QILN_CADDY_REQUEST_TIMEOUT_MS: duration.default(15_000),
  QILN_ROUTE_BASE_DOMAIN: required,
  QILN_ROUTING_PUBLIC_ORIGIN: required,
  QILN_ROUTING_INGRESS_ENDPOINT: required.default('http://127.0.0.1:8080'),
  QILN_PREVIEW_RECONCILE_INTERVAL_MS: duration.default(15_000),
  QILN_PREVIEW_VERIFICATION_TIMEOUT_MS: duration.default(10_000),
})

/**
 * No Web dotenv loading. A configured credential file replaces, rather than
 * supplements, the process environment as the source of service secrets.
 *
 * The catalog root is the only catalog setting. Its blueprint and recipe
 * directories are derived here, so no other layer assumes the layout.
 */
export async function loadWorkerConfig(): Promise<WorkerRuntimeConfig> {
  const result = environment.safeParse(process.env)
  if (!result.success) {
    const fields = result.error.issues.map(issue => issue.path.join('.'))
    throw new Error(`Invalid Worker configuration: ${fields.join(', ')}.`)
  }
  const env = result.data
  const catalog = path.resolve(env.QILN_CATALOG_PATH)
  const credential = parseWorkerCredential(await readCredentialSource(env.QILN_WORKER_CREDENTIAL_PATH))
  return {
    database: { url: env.DATABASE_URL },
    nats: { servers: env.NATS_SERVERS, token: credential.natsToken },
    catalog: {
      blueprints: path.join(catalog, 'blueprints'),
      recipes: path.join(catalog, 'recipes'),
    },
    bindings: await readHostBindings(env.QILN_HOST_BINDINGS_PATH),
    incus: {
      endpoint: env.INCUS_ENDPOINT,
      project: env.INCUS_PROJECT,
      rejectUnauthorized: env.INCUS_REJECT_UNAUTHORIZED === 'true',
      ...credential.incus,
    },
    caddy: {
      endpoint: env.QILN_CADDY_ENDPOINT,
      server: env.QILN_CADDY_SERVER,
      fallbackId: env.QILN_CADDY_FALLBACK_ID,
      timeoutMs: env.QILN_CADDY_REQUEST_TIMEOUT_MS,
    },
    routing: {
      baseDomain: env.QILN_ROUTE_BASE_DOMAIN,
      publicOrigin: env.QILN_ROUTING_PUBLIC_ORIGIN,
      ingressEndpoint: env.QILN_ROUTING_INGRESS_ENDPOINT,
      reconcileIntervalMs: env.QILN_PREVIEW_RECONCILE_INTERVAL_MS,
      verificationTimeoutMs: env.QILN_PREVIEW_VERIFICATION_TIMEOUT_MS,
    },
  }
}
