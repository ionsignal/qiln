import type { FastifyInstance } from 'fastify'
import type { QilnEngineController } from '@qiln/engine/server'
import type { CapsuleNatsChannel, CapsuleNatsChannelConfig } from '@qiln/core/server'
import type { Session } from '@server/plugins/session'
import type { Database, Persistence } from '@server/db'
import type { SshControlClient } from '@server/ssh'
import type { UpgradeRouter } from '@server/websocket/router'

type MultipartConfig = {
  directory: string
  maxFieldSizeBytes: number
  maxFileSizeBytes: number
  maxFiles: number
  maxParts: number
  maxHeaderPairs: number
}

type CookiesConfig = {
  name: string
  secret: string
  path: string
  domain: string | undefined
  sameSite: boolean | 'lax' | 'strict' | 'none'
  maxAge: number
}

type DevelopmentConfig = {
  publicOrigin: string
}

type MailgunConfig = {
  apiKey: string
  domain: string
  from: string
  mailingList: string
}

type ObservabilityConfig = {
  queries: boolean
}

type DatabaseConfig = {
  url: string
}

type NatsConfig = CapsuleNatsChannelConfig

type Server = {
  server: FastifyInstance
  start: () => Promise<void>
  stop: () => Promise<void>
}

type Config = {
  dev: boolean
  host: string
  port: number
  path: string
  ssl: string
  development: DevelopmentConfig
  database: DatabaseConfig
  nats: NatsConfig
  observability: ObservabilityConfig
  cookies: CookiesConfig
  multipart: MultipartConfig
  mailgun: MailgunConfig
}

type EnvironmentConfig = Config

type EnvironmentDefaults = Omit<Config, 'cookies' | 'nats'> & {
  cookies: Omit<CookiesConfig, 'secret'>
  nats: Omit<NatsConfig, 'token'>
}

declare module 'http' {
  interface IncomingMessage {
    session?: Session | null
  }
}

declare module 'fastify' {
  interface FastifyRequest {
    session: Session
  }

  interface FastifyInstance {
    db: Database
    persistence: Persistence
    engine: QilnEngineController
    channel: CapsuleNatsChannel
    ssh: SshControlClient
    upgrades: UpgradeRouter
    config: EnvironmentConfig
  }
}

export type {
  EnvironmentConfig,
  EnvironmentDefaults,
  Config,
  Server,
  CookiesConfig,
  DevelopmentConfig,
  MultipartConfig,
  MailgunConfig,
  NatsConfig,
  DatabaseConfig,
  ObservabilityConfig,
}
