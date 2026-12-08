import type { ZodType } from 'zod'
import { GlobalError, GlobalErrorCode } from '../errors'
import { type CapsuleBlueprintApplication } from '../schemas/blueprint/application'
import {
  CapsuleRouteApplicationDigestSchema,
  CapsuleRouteApplicationPinBodySchema,
  CapsuleRouteApplicationPinSchema,
  CapsuleRouteConfigurationDigestSchema,
  type CapsuleRouteApplicationPin,
  type CapsuleRouteApplicationPinBody,
  type CapsuleRouteConfigurationDigest,
} from '../schemas/capsule/preview'
import { deepFreeze, validationDetails } from '../utils/value'
import { digestCanonicalJsonValue } from './canonical'

function digestPreviewValue(value: unknown, schema: ZodType<string>, context: string): string {
  const digest = digestCanonicalJsonValue(value, { context })
  const parsed = schema.safeParse(digest)
  if (!parsed.success) {
    throw new GlobalError(
      `Generated ${context} digest failed validation.`,
      GlobalErrorCode.INTERNAL_ERROR,
      validationDetails(parsed.error),
    )
  }
  return parsed.data
}

/**
 * Status order carries no meaning, so sorting makes equal applications digest
 * equally.
 */
function normalizeApplication(application: CapsuleBlueprintApplication): CapsuleBlueprintApplication {
  return {
    ...application,
    verification: {
      ...application.verification,
      expected_statuses: [...application.verification.expected_statuses].sort((left, right) => left - right),
    },
  }
}

export function digestCapsuleRouteConfiguration(value: unknown): CapsuleRouteConfigurationDigest {
  return digestPreviewValue(value, CapsuleRouteConfigurationDigestSchema, 'capsule route provider configuration')
}

export function createCapsuleRouteApplicationPin(value: unknown): CapsuleRouteApplicationPin {
  const body = CapsuleRouteApplicationPinBodySchema.safeParse(value)
  if (!body.success) {
    throw new GlobalError(
      'Capsule route application pin body failed validation.',
      GlobalErrorCode.BAD_REQUEST,
      validationDetails(body.error),
    )
  }
  const normalized: CapsuleRouteApplicationPinBody = {
    schemaVersion: body.data.schemaVersion,
    blueprint: body.data.blueprint,
    application: normalizeApplication(body.data.application),
  }
  const pin = CapsuleRouteApplicationPinSchema.safeParse({
    ...normalized,
    digest: digestPreviewValue(normalized, CapsuleRouteApplicationDigestSchema, 'capsule route application'),
  })
  if (!pin.success) {
    throw new GlobalError(
      'Generated capsule route application pin failed validation.',
      GlobalErrorCode.INTERNAL_ERROR,
      validationDetails(pin.error),
    )
  }
  return deepFreeze(pin.data)
}

export function verifyCapsuleRouteApplicationPin(value: unknown): CapsuleRouteApplicationPin {
  const pin = CapsuleRouteApplicationPinSchema.safeParse(value)
  if (!pin.success) {
    throw new GlobalError(
      'Capsule route application pin failed validation.',
      GlobalErrorCode.BAD_REQUEST,
      validationDetails(pin.error),
    )
  }
  const { digest, ...body } = pin.data
  const canonical = createCapsuleRouteApplicationPin(body)
  if (canonical.digest !== digest) {
    throw new GlobalError(
      'Capsule route application pin does not match its canonical digest.',
      GlobalErrorCode.CONFLICT,
      {
        expectedDigest: digest,
        actualDigest: canonical.digest,
      },
    )
  }
  return canonical
}
