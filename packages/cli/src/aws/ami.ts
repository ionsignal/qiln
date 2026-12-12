import { z } from 'zod'
import { InstallerError } from '../diagnostic/error'
import { ARCHITECTURES, type PackageArchitecture } from '../architecture'
import { accountIdSchema } from './types'

const IMAGE_ID = /^ami-[0-9a-f]{8,17}$/
const SNAPSHOT_ID = /^snap-[0-9a-f]{8,17}$/

const AMI_INDEX: Readonly<Record<string, ImagePin>> = Object.freeze({
  'us-west-2': {
    ownerId: '099720109477',
    imageId: 'ami-0fb2d44dcddd9fb1b',
  },
})

export const imagePinSchema = z.strictObject({
  imageId: z.string().refine(isImageId, 'Expected an image ID.'),
  ownerId: accountIdSchema,
})

export type ImagePin = z.infer<typeof imagePinSchema>

export function isImageId(value: unknown): value is string {
  return typeof value === 'string' && IMAGE_ID.test(value)
}

export function isSnapshotId(value: unknown): value is string {
  return typeof value === 'string' && SNAPSHOT_ID.test(value)
}

export function findPin(region: string): ImagePin | null {
  const pin = Object.hasOwn(AMI_INDEX, region) ? AMI_INDEX[region] : undefined
  if (pin === undefined) {
    return null
  }
  if (!imagePinSchema.safeParse(pin).success) {
    throw new InstallerError({
      code: 'INTERNAL_ERROR',
    })
  }
  return pin
}

export function packageArchitectureOf(imageArchitecture: string): PackageArchitecture | null {
  return ARCHITECTURES.find(row => row.aws === imageArchitecture)?.package ?? null
}
