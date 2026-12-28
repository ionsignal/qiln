import { INSTALLER_SPEC } from '../spec'
import { validateHostPreflight } from '../preflight/host'
import { validateLocalIncus } from '../preflight/incus'
import { validateSourcePreflight } from '../preflight/source'
import { validateNetworkPreflight } from '../preflight/network'
import { validateStoragePreflight } from '../preflight/storage'
import { devLayout } from '../layout'
import { localBinding } from '../records'
import { reportNetwork, reportStorage } from './report'
import type { Retry } from '../retry'
import type { Publish } from '../types'
import type { InstallationTarget } from './types'

const { ports, localSshListenAddress } = INSTALLER_SPEC.ingress

/**
 * Both SSH ports listen on all host IPv4 interfaces. HTTP reaches the
 * orchestrator through the root edge instead.
 */
const PUBLISH: Publish = {
  address: localSshListenAddress,
  nat: false,
  ports: [ports.admin, ports.gateway],
}

/**
 * This machine: the operator-side host checks, the local Incus socket, and the
 * development layout. `commands` names the workflow that diagnostics tell the
 * operator to run again, and `signal` is the cancellation of the invocation.
 * The local orchestrator registers no public name.
 */
export const localTarget = (commands: Retry, signal: AbortSignal): InstallationTarget => ({
  name: INSTALLER_SPEC.state.localName,
  retry: commands,
  signal,
  async withHost(reporter, retry, use) {
    const layout = devLayout
    const preflight = await validateHostPreflight(retry)
    reporter.row(
      'verified',
      'Host',
      `Ubuntu ${preflight.distributionVersion} · ${preflight.architecture.package} · kernel ${preflight.kernelRelease}`,
    )
    reporter.row(
      'verified',
      'Incus package',
      `${preflight.incusPackageName}=${preflight.incusPackageVersion} · package metadata is not publisher provenance evidence`,
    )
    return await use({
      binding: await localBinding(retry),
      architecture: preflight.architecture,
      layout,
      publish: PUBLISH,
      registration: null,
      sshKeygen: preflight.commandPaths['ssh-keygen'],
      checkout: {
        kind: 'operator',
        root: async path => (await validateSourcePreflight(path, preflight.commandPaths.git, retry)).sourceRoot,
      },
      withIncus: async useIncus => {
        const incus = await validateLocalIncus(preflight.architecture, retry, signal)
        reporter.row(
          'verified',
          'Incus',
          `local ${incus.server.environment.serverVersion} Unix-socket access · ${preflight.architecture.incus} supported`,
        )
        return await useIncus({
          client: incus.client,
          extensions: incus.server.apiExtensions,
          verifyLayout: async () => {
            const storage = await validateStoragePreflight(preflight, incus.client, layout, retry)
            reportStorage(reporter, layout, storage, ` · host ZFS health is ${storage.hostPoolHealth}`)
            reportNetwork(reporter, layout, await validateNetworkPreflight(preflight, incus.client, layout, retry))
          },
        })
      },
    })
  },
})
