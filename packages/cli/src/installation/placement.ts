import { INSTALLER_SPEC } from './spec'
import { InstallerError } from '../diagnostic/error'
import { sameJson } from '../json'
import type { Layout } from './layout'
import type { InstallationInputs } from './types'
import type { IncusConfigMap, IncusNetworkAcl } from '../transport/incus/types'

const GiB = 1_073_741_824
const { capsules } = INSTALLER_SPEC

function bytesOf(size: string): number {
  const match = /^([1-9][0-9]*)GiB$/.exec(size)
  if (match === null) {
    throw new RangeError(`The volume size '${size}' must be a whole number of GiB.`)
  }
  return Number(match[1]) * GiB
}

/**
 * Every capsule NIC binds this ACL, so capsules accept ingress from the
 * orchestrator alone: its SSH gateway reaches port 22, and Caddy and the preview
 * probes reach whichever application ports Blueprints declare. Egress stays
 * open through the NIC's default action.
 */
export function aclInput({ orchestrator }: Layout): IncusNetworkAcl {
  return {
    name: capsules.acl,
    description: 'Qiln capsules accept ingress from the orchestrator only',
    config: {},
    ingress: [{ action: 'allow', source: orchestrator.ipv4Address, state: 'enabled' }],
    egress: [],
  }
}

/**
 * Capsule NICs may already be bound to an existing ACL, so a different one is
 * refused instead of being edited.
 */
export function assertAcl(acl: IncusNetworkAcl, layout: Layout, retry: string): void {
  if (sameJson(acl, aclInput(layout))) {
    return
  }
  throw new InstallerError({
    code: 'INCOMPATIBLE_INCUS_ACL',
    facts: [
      [
        'Observed',
        `ACL '${acl.name}' reports description='${acl.description}', config keys '${Object.keys(acl.config).join(', ') || 'none'}', ${acl.ingress.length} ingress rules, and ${acl.egress.length} egress rules; it must allow ingress from '${layout.orchestrator.ipv4Address}' only and define no egress rules.`,
      ],
    ],
    retry,
  })
}

/**
 * The host bindings the Worker admits capsules against. The pool and network
 * come from the layout, the reserve is the PostgreSQL volume plus the
 * orchestrator state headroom, and the directories are what Blueprints bind by
 * name. The Worker reads GPU inventory from Incus itself.
 */
export function bindingValues({ layout }: InstallationInputs): IncusConfigMap {
  const bindings = {
    schemaVersion: capsules.bindingsSchemaVersion,
    pool: layout.pool.name,
    network: layout.network.name,
    acl: capsules.acl,
    directories: capsules.directories,
    reserveBytes: bytesOf(layout.postgres.config.size) + capsules.reserveGiB * GiB,
    volumeQuotaBytes: capsules.volumeQuotaGiB * GiB,
  }
  return { [capsules.bindingsKey]: `${JSON.stringify(bindings, null, 2)}\n` }
}
