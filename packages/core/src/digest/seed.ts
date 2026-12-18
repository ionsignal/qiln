import { GlobalError, GlobalErrorCode } from '../errors'
import {
  SeedBuildDigestSchema,
  SeedBuildIdentitySchema,
  type SeedBuildDigest,
  type SeedBuildIdentity,
} from '../schemas/seed/build'
import { deepFreeze, validationDetails } from '../utils/value'
import { digestCanonicalJsonValue } from './canonical'

/**
 * The digest binds the reviewed recipe, exact image and effective installation
 * policy. It identifies compatible builds rather than individual attempts.
 */
export function digestSeedBuild(value: unknown): SeedBuildDigest {
  const identity = SeedBuildIdentitySchema.safeParse(value)
  if (!identity.success) {
    throw new GlobalError(
      'Seed build identity failed validation.',
      GlobalErrorCode.BAD_REQUEST,
      validationDetails(identity.error),
    )
  }
  return SeedBuildDigestSchema.parse(
    digestCanonicalJsonValue(identity.data, {
      context: 'seed build identity',
    }),
  )
}

export function verifySeedBuildIdentity(value: unknown, digest: string): SeedBuildIdentity {
  const identity = SeedBuildIdentitySchema.parse(value)
  const expected = SeedBuildDigestSchema.parse(digest)
  if (digestSeedBuild(identity) !== expected) {
    throw new GlobalError('Seed build identity does not match its recorded digest.', GlobalErrorCode.CONFLICT)
  }
  return deepFreeze(identity)
}
