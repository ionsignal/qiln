import { request } from 'undici'
import { CapsuleRouteVerificationEvidenceSchema, type CapsuleRouteVerificationEvidence } from '@qiln/core/server'
import { IncusError } from '../../../../errors'
import { parseRoutingIngressEndpoint } from '../../../../endpoint'
import type { PreviewPlan } from './types'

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

  public async upstream(plan: PreviewPlan): Promise<void> {
    await this.check(this.upstreamUrl(plan), plan, false)
  }

  public async route(plan: PreviewPlan): Promise<CapsuleRouteVerificationEvidence> {
    await this.upstream(plan)
    await this.check(new URL(plan.verificationPath, this.ingressBaseUrl).toString(), plan, true)
    return CapsuleRouteVerificationEvidenceSchema.parse({
      configurationDigest: plan.configurationDigest,
      upstreamVerified: true,
      routeVerified: true,
      verifiedAt: new Date().toISOString(),
    })
  }

  private upstreamUrl(plan: PreviewPlan): string {
    const host = plan.runtimeIp.includes(':') ? `[${plan.runtimeIp}]` : plan.runtimeIp
    return `http://${host}:${plan.port}${plan.verificationPath}`
  }

  /**
   * The connection destination stays independent from the HTTP virtual host.
   * Ingress checks connect to loopback and select the preview route by Host.
   *
   * Requests do not follow redirects, so a redirect undergoes ordinary status
   * matching. Response content is not verification evidence and is discarded
   * without waiting for an application-controlled body to finish.
   */
  private async check(url: string, plan: PreviewPlan, ingress: boolean): Promise<void> {
    const signal = AbortSignal.timeout(this.timeoutMs)
    let status: number
    try {
      const response = await request(url, {
        method: plan.verificationMethod,
        ...(ingress ? { headers: { host: plan.host } } : {}),
        headersTimeout: 0,
        bodyTimeout: 0,
        signal,
      })
      response.body.once('error', () => {})
      response.body.destroy()
      status = response.statusCode
    } catch (error: unknown) {
      throw new IncusError(
        ingress ? 'Preview route verification failed.' : 'Preview upstream verification failed.',
        'TRANSPORT_ERROR',
        {
          previewId: plan.previewId,
          capsuleId: plan.capsuleId,
          applicationName: plan.applicationName,
          ingress,
          timedOut: signal.aborted,
          error: error instanceof Error ? { name: error.name, message: error.message } : { value: error },
        },
      )
    }
    if (!plan.expectedStatuses.includes(status)) {
      throw new IncusError(
        ingress
          ? 'Preview route verification returned an unexpected status.'
          : 'Preview upstream verification returned an unexpected status.',
        'CONFLICT',
        {
          previewId: plan.previewId,
          capsuleId: plan.capsuleId,
          applicationName: plan.applicationName,
          status,
          expectedStatuses: plan.expectedStatuses,
          ingress,
        },
      )
    }
  }
}
