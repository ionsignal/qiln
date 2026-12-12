import { FAILURES, requestSchema } from './protocol'
import { caller, credentials, expiresAt } from './credentials'
import { classifier } from '../child/classify'
import { serveChild } from '../child/serve'
import { verifyIdentity } from './identity'
import type { AwsAuthentication } from '../types'

async function authenticate(region: string): Promise<AwsAuthentication> {
  const resolved = await credentials(region)
  return {
    identity: verifyIdentity(await caller(resolved, region)),
    expiresAt: expiresAt(resolved),
  }
}

serveChild({
  requestSchema,
  execute: request => authenticate(request.region),
  classify: classifier({ codes: FAILURES }),
  invalidRequest: 'AWS_PROFILE_INVALID',
})
