import { createPublicKey } from 'node:crypto'
import { fingerprintOf } from './key'
import { ssh2Utils } from './ssh2'

export interface PrivateKey {
  type: string
  fingerprint: string
}

/**
 * Generates an unencrypted Ed25519 private key in OpenSSH format, in memory.
 */
export function generatePrivateKey(comment: string): Buffer {
  return Buffer.from(ssh2Utils.generateKeyPairSync('ed25519', { comment }).private)
}

/**
 * Parses one unencrypted private key. ssh2 reads the stored public and private
 * halves independently, so the public key is derived again from the private
 * half and must agree. Null means the bytes are not such a key.
 */
export function parsePrivateKey(privateKey: Buffer): PrivateKey | null {
  try {
    const key = ssh2Utils.parseKey(privateKey)
    if (key instanceof Error || !key.isPrivateKey()) {
      return null
    }
    const derived = createPublicKey(key.getPrivatePEM())
    return derived.equals(createPublicKey(key.getPublicPEM()))
      ? { type: key.type, fingerprint: fingerprintOf(key.getPublicSSH()) }
      : null
  } catch {
    return null
  }
}

/**
 * Derives the public fingerprint of an unencrypted Ed25519 private key. Null
 * means the bytes are not such a key, so callers refuse before connecting.
 */
export function privateKeyFingerprint(privateKey: Buffer): string | null {
  const key = parsePrivateKey(privateKey)
  return key?.type === 'ssh-ed25519' ? key.fingerprint : null
}
