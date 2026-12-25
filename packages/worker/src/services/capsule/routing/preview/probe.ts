import { request } from 'undici'
import { CapsuleRouteVerificationEvidenceSchema, isRecord, type CapsuleRouteVerificationEvidence } from '@qiln/core/server'
import { parseRoutingIngressEndpoint } from '../../../../endpoint'
import type { PreviewPlan } from './types'

const REQUEST_ERROR_KINDS: Partial<Record<string, 'refused' | 'timeout'>> = {
  ECONNREFUSED: 'refused',
  ETIMEDOUT: 'timeout',
  UND_ERR_CONNECT_TIMEOUT: 'timeout',
}

export type ProbeTarget = 'upstream' | 'ingress'

export type ProbeFailure = { target: ProbeTarget } & (
  | { kind: 'refused' | 'timeout' | 'transport_error'; code: string | null; reason: string }
  | { kind: 'unexpected_status'; status: number; expectedStatuses: readonly number[] }
)

export type ProbeResult = { kind: 'ready' } | ProbeFailure
export type RouteProbeResult = { kind: 'ready'; evidence: CapsuleRouteVerificationEvidence } | ProbeFailure

export interface PreviewProbeOptions {
  ingressEndpoint: string
  timeoutMs: number
}

export class PreviewProbe {
  private readonly ingressBaseUrl: string
  private readonly timeoutMs: number

  constructor(options: PreviewProbeOptions) {
    this.ingressBaseUrl = parseRoutingIngressEndpoint(options.ingressEndpoint).baseUrl
    this.timeoutMs = options.timeoutMs
  }

  public async upstream(plan: PreviewPlan): Promise<ProbeResult> {
    return await this.observe('upstream', plan)
  }

  public async route(plan: PreviewPlan): Promise<RouteProbeResult> {
    const upstream = await this.upstream(plan)
    const result = upstream.kind === 'ready' ? await this.observe('ingress', plan) : upstream
    if (result.kind !== 'ready') {
      return result
    }
    return {
      kind: 'ready',
      evidence: CapsuleRouteVerificationEvidenceSchema.parse({
        configurationDigest: plan.configurationDigest,
        upstreamVerified: true,
        routeVerified: true,
        verifiedAt: new Date().toISOString(),
      }),
    }
  }

  private url(target: ProbeTarget, { runtimeIp, port, verificationPath }: PreviewPlan): string | URL {
    if (target === 'ingress') {
      return new URL(verificationPath, this.ingressBaseUrl)
    }
    const host = runtimeIp.includes(':') ? `[${runtimeIp}]` : runtimeIp
    return `http://${host}:${port}${verificationPath}`
  }

  /**
   * The connection destination stays independent from the HTTP virtual host.
   * Requests do not follow redirects, so a redirect undergoes ordinary status
   * matching. Response content is not verification evidence and is discarded
   * without waiting for an application-controlled body to finish.
   */
  private async observe(target: ProbeTarget, plan: PreviewPlan): Promise<ProbeResult> {
    const url = this.url(target, plan)
    const signal = AbortSignal.timeout(this.timeoutMs)
    let status: number
    try {
      const response = await request(url, {
        method: plan.verificationMethod,
        ...(target === 'ingress' ? { headers: { host: plan.host } } : {}),
        headersTimeout: 0,
        bodyTimeout: 0,
        signal,
      })
      response.body.once('error', () => {})
      response.body.destroy()
      status = response.statusCode
    } catch (error: unknown) {
      const code = isRecord(error) && typeof error.code === 'string' ? error.code : null
      return {
        target,
        code,
        kind: signal.aborted ? 'timeout' : (REQUEST_ERROR_KINDS[code ?? ''] ?? 'transport_error'),
        reason: error instanceof Error ? error.message : String(error),
      }
    }
    if (plan.expectedStatuses.includes(status)) {
      return { kind: 'ready' }
    }
    return { kind: 'unexpected_status', target, status, expectedStatuses: plan.expectedStatuses }
  }
}
