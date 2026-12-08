import { z } from 'zod'
import {
  CapsuleRootfsImagePinSchema,
  CapsuleVolumeSourcePinsSchema,
  verifyCapsuleBlueprintPin,
  type CapsuleBlueprintPin,
  type CapsuleRootfsImagePin,
  type CapsuleVolumeSourcePins,
} from '@qiln/core/server'
import { IncusError } from '../../errors'

export interface CapsulePins {
  blueprint: CapsuleBlueprintPin
  rootfsImagePin: CapsuleRootfsImagePin
}

/**
 * Verifies the write-once reconstruction pins stored on a capsule row without
 * consulting the mutable catalog or provider state. The rootfs pin must still
 * agree with the Blueprint image alias that declared it.
 */
export function readPins(capsule: { id: string; blueprintPin: unknown; rootfsImagePin: unknown }): CapsulePins {
  const blueprint = verifyCapsuleBlueprintPin(capsule.blueprintPin)
  const rootfs = CapsuleRootfsImagePinSchema.safeParse(capsule.rootfsImagePin)
  if (!rootfs.success) {
    throw new IncusError('Capsule rootfs image pin is invalid.', 'CONFLICT', {
      capsuleId: capsule.id,
      validation: z.treeifyError(rootfs.error),
    })
  }
  if (rootfs.data.sourceAlias !== blueprint.blueprint.image_alias) {
    throw new IncusError('Capsule rootfs image pin does not match its Blueprint image alias.', 'CONFLICT', {
      capsuleId: capsule.id,
      expectedSourceAlias: blueprint.blueprint.image_alias,
      actualSourceAlias: rootfs.data.sourceAlias,
    })
  }
  return {
    blueprint,
    rootfsImagePin: rootfs.data,
  }
}

/**
 * Reads the write-once volume source pins. Consumers that never clone volumes
 * need only `readPins`.
 */
export function readVolumeSources(capsule: { id: string; volumeSources: unknown }): CapsuleVolumeSourcePins {
  const parsed = CapsuleVolumeSourcePinsSchema.safeParse(capsule.volumeSources)
  if (!parsed.success) {
    throw new IncusError('Capsule volume source pins are invalid.', 'CONFLICT', {
      capsuleId: capsule.id,
      validation: z.treeifyError(parsed.error),
    })
  }
  return parsed.data
}
