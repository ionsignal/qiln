import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { EnvironmentDefaults } from '@/types'

const mode = process.env.NODE_ENV
const dev = mode !== 'production'
const host = (dev ? process.env.VITE_HOST_DEV : process.env.VITE_HOST_PROD) ?? 'localhost'
const defaultAppPath = path.resolve(fileURLToPath(new URL('../..', import.meta.url)))
const configuredAppPath = process.env.FASTIFY_APP_PATH?.trim()
const appPath = path.resolve(configuredAppPath || defaultAppPath)

function envInteger(name: string, fallback: number): number {
  const value = process.env[name]
  if (value === undefined) {
    return fallback
  }
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error(`${name} must be a non-negative safe integer.`)
  }
  return Number(value)
}

export default {
  dev,
  host,
  port: 3002,
  ssl: process.env.VITE_ENABLE_SSL ?? 'false',
  path: appPath,
  development: {
    publicOrigin: process.env.QILN_DEV_PUBLIC_ORIGIN ?? '',
  },
  cookies: {
    path: '/',
    name: process.env.COOKIE_NAME ?? 'qiln_session',
    domain: host === 'localhost' ? undefined : host,
    sameSite: 'lax',
    maxAge: 60 * 60 * 24,
  },
  multipart: {
    directory: process.env.UPLOAD_DIRECTORY ?? 'data/projects',
    maxFieldSizeBytes: envInteger('UPLOAD_MAX_FIELD_SIZE_BYTES', 1024),
    maxFileSizeBytes: envInteger('UPLOAD_MAX_FILE_SIZE_BYTES', 5 * 1024 * 1024),
    maxFiles: envInteger('UPLOAD_MAX_FILES', 1),
    maxParts: envInteger('UPLOAD_MAX_PARTS', 10),
    maxHeaderPairs: envInteger('UPLOAD_MAX_HEADER_PAIRS', 50),
  },
  mailgun: {
    apiKey: process.env.MAILGUN_API_KEY ?? '',
    domain: process.env.MAILGUN_DOMAIN ?? '',
    from: process.env.MAILGUN_FROM_EMAIL ?? '',
    mailingList: process.env.MAILGUN_MAILING_LIST ?? '',
  },
  database: {
    url: process.env.DATABASE_URL ?? '',
  },
  observability: {
    queries: process.env.DATABASE_LOG_QUERIES === 'true',
  },
  nats: {
    servers: process.env.NATS_SERVERS ? process.env.NATS_SERVERS.split(',') : ['nats://localhost:4222'],
  },
} satisfies EnvironmentDefaults
