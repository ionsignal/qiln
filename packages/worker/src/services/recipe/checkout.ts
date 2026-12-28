/// <reference path="../../assets.d.ts" />
import { createHash } from 'node:crypto'
import checkoutScript from './scripts/checkout.sh?raw'

/**
 * The installer stages exactly the bytes this digest covers, and the digest
 * enters the seed build identity. Changing the helper therefore selects a new
 * seed build instead of reusing one installed by another implementation.
 */
export const checkoutDigest = `sha256:${createHash('sha256').update(checkoutScript).digest('hex')}`

export { checkoutScript }
