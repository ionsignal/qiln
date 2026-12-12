import { z } from 'zod'
import { AWS_SPEC } from '../../spec'
import { isImageId, isSnapshotId } from '../../ami'
import { isTimestamp } from '../../../guards'
import { isAccountId } from '../../types'
import { placementSchema } from '../layout'
import { DiscoveryError, issueOf } from './failure'
import type { Discovery } from './types'

const { maximumDevices, maximumZones } = AWS_SPEC.compute.discovery

/**
 * Structural validation only. A passing discovery has the expected shape and
 * bounds; it is not established to be compatible or internally consistent.
 * Those judgements belong to `evaluate`. Every leaf carries an authored
 * message, because that message is the only schema text that reaches a
 * diagnostic.
 */
const text = z.custom<string>(
  value => typeof value === 'string' && value.length >= 1 && value.length <= 256,
  'text',
)
const count = z.custom<number>(value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0, 'count')
const flag = z.custom<boolean>(value => typeof value === 'boolean', 'boolean')
const timestamp = z.custom<string>(isTimestamp, 'timestamp')
const texts = list(text, 32)

function list<Item extends z.ZodType>(item: Item, maximum: number) {
  return z.array(item).max(maximum, 'list within its bound')
}

const ebs = z.strictObject({
  snapshotId: z.custom<string>(isSnapshotId, 'snapshot ID').nullable(),
  volumeSizeGiB: count.nullable(),
  volumeType: text.nullable(),
  iops: count.nullable(),
  throughput: count.nullable(),
  encrypted: flag.nullable(),
  deleteOnTermination: flag.nullable(),
})

const device = z.strictObject({
  deviceName: text,
  virtualName: text.nullable(),
  noDevice: flag,
  ebs: ebs.nullable(),
})

const image = z.strictObject({
  id: z.custom<string>(isImageId, 'image ID'),
  ownerId: z.custom<string>(isAccountId, 'account ID'),
  name: text,
  createdAt: timestamp,
  architecture: text,
  state: text,
  imageType: text,
  rootDeviceType: text,
  rootDeviceName: text.nullable(),
  virtualizationType: text,
  enaSupport: flag.nullable(),
  bootMode: text.nullable(),
  deprecationTime: timestamp.nullable(),
  productCodes: texts,
  devices: list(device, maximumDevices),
})

const gpu = z.strictObject({
  manufacturer: text,
  name: text,
  count,
  memoryMiB: count,
})

const instanceType = z.strictObject({
  name: text,
  architectures: texts,
  usageClasses: texts,
  rootDeviceTypes: texts,
  virtualizationTypes: texts,
  bootModes: texts,
  enaSupport: text.nullable(),
  gpus: list(gpu, 16),
  gpuMemoryMiB: count.nullable(),
  vcpus: count,
  memoryMiB: count,
  instanceStorageGB: count.nullable(),
  ebsSupport: text.nullable(),
})

const zone = z
  .strictObject({
    id: text,
    name: text,
    state: text,
  })
  .refine(({ id, name }) => placementSchema.safeParse({ id, name }).success, 'zone ID and name')

export const discoverySchema: z.ZodType<Discovery> = z.strictObject({
  discoveredAt: timestamp,
  image: image.nullable(),
  instanceType: instanceType.nullable(),
  zones: list(zone, maximumZones),
  offeredZoneIds: list(text, maximumZones),
})

export function assertDiscovery(value: unknown): asserts value is Discovery {
  const parsed = discoverySchema.safeParse(value)
  if (!parsed.success) {
    throw new DiscoveryError(issueOf(parsed.error, value))
  }
}
