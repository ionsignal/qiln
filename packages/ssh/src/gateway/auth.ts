import { timingSafeEqual } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { SshPublicKeyAlgorithm } from '@qiln/core/server'
import { parseSshPublicKeyBlob } from '../key'
import { parseGatewayUsername } from '../openssh'
import { ssh2Utils } from '../ssh2'
import type { PublicKeyAuthContext } from 'ssh2'
import type { SshCanonicalPublicKey } from '@qiln/core/server'
import type { SshGatewayPolicy } from './types'

export type SshGatewayAuthenticationResult =
  | {
      kind: 'probe_accepted'
    }
  | {
      kind: 'authenticated'
      key: SshCanonicalPublicKey
      ticket: string
    }
  | {
      kind: 'rejected'
    }

function buffersEqual(left: Buffer, right: Buffer): boolean {
  return left.length === right.length && timingSafeEqual(left, right)
}

function hasApprovedUserAuthenticationSignature(context: PublicKeyAuthContext, key: SshCanonicalPublicKey): boolean {
  if (key.algorithm !== SshPublicKeyAlgorithm.RSA) {
    return true
  }
  return context.hashAlgo === 'sha256' || context.hashAlgo === 'sha512'
}

/**
 * Verifies a signed ssh2 public-key authentication request using ssh2's parsed
 * key primitive and the exact userauth blob and signature supplied by ssh2.
 */
export function verifySignedPublicKeyRequest(context: PublicKeyAuthContext, key: SshCanonicalPublicKey): boolean {
  if (!context.signature || !context.blob) {
    return false
  }
  if (!hasApprovedUserAuthenticationSignature(context, key)) {
    return false
  }
  const parsedKey = ssh2Utils.parseKey(context.key.data)
  if (parsedKey instanceof Error || Array.isArray(parsedKey)) {
    return false
  }
  if (parsedKey.type !== context.key.algo || parsedKey.type !== key.algorithm) {
    return false
  }
  let parsedPublicBlob: Buffer
  try {
    parsedPublicBlob = parsedKey.getPublicSSH()
  } catch {
    return false
  }
  const canonicalPublicBlob = Buffer.from(key.publicKeyBlob, 'base64')
  if (!buffersEqual(parsedPublicBlob, canonicalPublicBlob)) {
    return false
  }
  try {
    return parsedKey.verify(context.blob, context.signature, context.hashAlgo) === true
  } catch {
    return false
  }
}

/**
 * Evaluates one public-key authentication request.
 */
export async function authenticateGatewayPublicKey(
  context: PublicKeyAuthContext,
  policy: SshGatewayPolicy,
): Promise<SshGatewayAuthenticationResult> {
  const grantId = parseGatewayUsername(context.username)
  if (grantId === null) {
    return {
      kind: 'rejected',
    }
  }
  try {
    const key = parseSshPublicKeyBlob(context.key.data, context.key.algo)
    if (!context.signature) {
      const { eligible } = await policy.checkGatewayKeyEligibility({ grantId, key })
      return {
        kind: eligible ? 'probe_accepted' : 'rejected',
      }
    }
    if (!verifySignedPublicKeyRequest(context, key)) {
      return {
        kind: 'rejected',
      }
    }
    const { ticket } = await policy.issueGatewayTicket({ grantId, key })
    return {
      kind: 'authenticated',
      key,
      ticket,
    }
  } catch {
    return {
      kind: 'rejected',
    }
  }
}
