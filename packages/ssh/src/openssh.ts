import { MAX_SSH_CONFIG_LENGTH, SshConfigAliasSchema, type SshOpenSshConfigOutput } from '@qiln/core/server'
import { sshConflict } from './host/errors'
import type { SshPolicyConfig } from './host/types'

const GATEWAY_USERNAME_PREFIX = 'qiln-'
const GRANT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const CONFIG_ARGUMENT_PATTERN = /^[^\s"'#\\\u0000-\u001f\u007f]+$/

export interface OpenSshGrant {
  grantId: string
  capsuleId: string
  capsuleName: string
}

/**
 * Reads the grant ID from an outer SSH username of the form `qiln-<grant-uuid>`.
 * Only the canonical lowercase UUIDv7 form is accepted.
 */
export function parseGatewayUsername(username: string): string | null {
  const grantId = username.slice(GATEWAY_USERNAME_PREFIX.length)
  return username.startsWith(GATEWAY_USERNAME_PREFIX) && GRANT_ID_PATTERN.test(grantId) ? grantId : null
}

export function formatGatewayUsername(grantId: string): string {
  if (!GRANT_ID_PATTERN.test(grantId)) {
    throw sshConflict('The SSH grant ID cannot be encoded as a gateway username.', { grantId })
  }
  return `${GATEWAY_USERNAME_PREFIX}${grantId}`
}

function parseAlias(value: string): string {
  const alias = SshConfigAliasSchema.safeParse(value)
  if (!alias.success) {
    throw sshConflict('An SSH host alias cannot be rendered safely in an OpenSSH configuration.', { alias: value })
  }
  return alias.data
}

function parseArgument(value: string, field: string): string {
  if (!CONFIG_ARGUMENT_PATTERN.test(value)) {
    throw sshConflict(`Configured SSH ${field} cannot be rendered safely in an OpenSSH configuration.`)
  }
  return value
}

function renderHost(alias: string, options: Record<string, string>): string {
  const lines = Object.entries(options).map(([keyword, value]) => `  ${keyword} ${value}\n`)
  return `Host ${alias}\n${lines.join('')}`
}

/**
 * Renders one complete, replaceable OpenSSH document for the given grants.
 */
export function renderOpenSshConfig(
  settings: SshPolicyConfig,
  grants: readonly OpenSshGrant[],
): SshOpenSshConfigOutput {
  const { capsuleHostAliasPrefix: prefix } = settings
  const gatewayHostAlias = parseAlias(settings.gatewayHostAlias)
  if (grants.length === 0) {
    return { gatewayHostAlias, capsules: [], config: '' }
  }
  const capsules = grants.map(({ grantId, capsuleId, capsuleName }) => ({
    grantId,
    capsuleId,
    capsuleName,
    capsuleHostAlias: parseAlias(`${prefix}-${capsuleName.toLowerCase()}-${capsuleId.slice(-8)}`),
  }))
  const aliases = new Set([gatewayHostAlias, ...capsules.map(capsule => capsule.capsuleHostAlias)])
  if (aliases.size !== capsules.length + 1) {
    throw sshConflict('The OpenSSH configuration would contain duplicate host aliases.')
  }
  const shared = {
    IdentityFile: parseArgument(settings.defaultIdentityFile, 'default identity file'),
    IdentitiesOnly: 'yes',
    ForwardAgent: 'no',
    ControlPath: 'none',
  }
  const gateway = renderHost(gatewayHostAlias, {
    HostName: parseArgument(settings.publicHost, 'public host'),
    Port: String(settings.publicPort),
    ...shared,
    RequestTTY: 'no',
    LogLevel: 'ERROR',
  })
  const hosts = capsules.map(({ grantId, capsuleId, capsuleHostAlias }) =>
    renderHost(capsuleHostAlias, {
      HostKeyAlias: parseAlias(`${prefix}-${capsuleId}`),
      User: 'qiln',
      ...shared,
      ProxyCommand: `ssh -l ${formatGatewayUsername(grantId)} ${gatewayHostAlias}`,
    }),
  )
  const config = [gateway, ...hosts].join('\n')
  if (config.length > MAX_SSH_CONFIG_LENGTH) {
    throw sshConflict('The OpenSSH configuration exceeds its supported size.', { capsuleCount: capsules.length })
  }
  return { gatewayHostAlias, capsules, config }
}
