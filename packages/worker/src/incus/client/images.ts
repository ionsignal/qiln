import { z } from 'zod'
import {
  CAPSULE_ROOTFS_IMAGE_PIN_SCHEMA_VERSION,
  CapsuleRootfsImageAliasSchema,
  CapsuleRootfsImagePinSchema,
  CapsuleRootfsImageProjectSchema,
  CapsuleRootfsImageProvider,
  type CapsuleRootfsImagePin,
  type SeedRecipeArchitecture,
} from '@qiln/core/server'
import { IncusError } from '../../errors'
import { IncusImageAliasSchema, IncusImageSchema } from './schemas/image'
import type { IncusImage, IncusImageAlias } from './schemas/image'
import type { IIncusTransport } from './types'

const READ_TIMEOUT_MS = 15_000
const ARCHITECTURES = {
  amd64: 'x86_64',
} satisfies Record<SeedRecipeArchitecture, string>

export const DEFAULT_INCUS_IMAGE_PROJECT = 'default'

/**
 * Resolves mutable Incus image aliases into immutable rootfs reconstruction
 * pins and verifies exact persisted fingerprints without consulting aliases.
 */
export class IncusImagesClient {
  constructor(private readonly transport: IIncusTransport) {}

  /**
   * Resolves one configured Blueprint image alias at create acceptance.
   *
   * The resulting fingerprint, not the alias, becomes durable rootfs authority
   * for create execution, Snapshot Capture, and committed snapshots.
   */
  public async resolve(
    alias: string,
    project: string = DEFAULT_INCUS_IMAGE_PROJECT,
    architecture?: SeedRecipeArchitecture,
  ): Promise<CapsuleRootfsImagePin> {
    const sourceAlias = this.parseAlias(alias)
    const sourceProject = this.parseProject(project)
    const aliasRecord = await this.readAlias(sourceProject, sourceAlias)
    const pin = this.parsePin(
      {
        schemaVersion: CAPSULE_ROOTFS_IMAGE_PIN_SCHEMA_VERSION,
        provider: CapsuleRootfsImageProvider.INCUS,
        project: sourceProject,
        fingerprint: aliasRecord.target,
        sourceAlias,
      },
      'resolved Incus rootfs image pin',
    )
    return await this.verify(pin, architecture)
  }

  /**
   * Positively verifies that one persisted exact image identity remains
   * available. This method never falls back to the pin's historical alias.
   */
  public async verify(value: unknown, architecture?: SeedRecipeArchitecture): Promise<CapsuleRootfsImagePin> {
    const pin = this.parsePin(value, 'persisted Incus rootfs image pin')
    const image = await this.readImage(pin.project, pin.fingerprint)
    if (image.fingerprint !== pin.fingerprint || image.type !== 'container') {
      throw new IncusError('Incus returned an image that does not match the pinned container identity.', 'CONFLICT', {
        project: pin.project,
        expectedFingerprint: pin.fingerprint,
        actualFingerprint: image.fingerprint,
        imageType: image.type,
      })
    }
    if (architecture !== undefined && image.architecture !== ARCHITECTURES[architecture]) {
      throw new IncusError('The Incus image architecture is incompatible with the reviewed seed recipe.', 'CONFLICT', {
        fingerprint: pin.fingerprint,
        expectedArchitecture: ARCHITECTURES[architecture],
        actualArchitecture: image.architecture,
      })
    }
    return pin
  }

  private async readAlias(project: string, alias: string): Promise<IncusImageAlias> {
    const { data } = await this.transport.read(`/images/aliases/${encodeURIComponent(alias)}`, 'GET', {
      project,
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    })
    const parsed = IncusImageAliasSchema.safeParse(data)
    if (!parsed.success) {
      throw new IncusError('Failed to parse Incus image alias metadata.', 'VALIDATION_ERROR', {
        project,
        alias,
        validation: z.treeifyError(parsed.error),
      })
    }
    return parsed.data
  }

  private async readImage(project: string, fingerprint: string): Promise<IncusImage> {
    const { data } = await this.transport.read(`/images/${encodeURIComponent(fingerprint)}`, 'GET', {
      project,
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    })
    const parsed = IncusImageSchema.safeParse(data)
    if (!parsed.success) {
      throw new IncusError('Failed to parse Incus image metadata.', 'VALIDATION_ERROR', {
        project,
        fingerprint,
        validation: z.treeifyError(parsed.error),
      })
    }
    return parsed.data
  }

  private parseAlias(value: string): string {
    const parsed = CapsuleRootfsImageAliasSchema.safeParse(value)
    if (!parsed.success) {
      throw new IncusError('Invalid Incus rootfs image alias.', 'VALIDATION_ERROR', {
        validation: z.treeifyError(parsed.error),
      })
    }
    return parsed.data
  }

  private parseProject(value: string): string {
    const parsed = CapsuleRootfsImageProjectSchema.safeParse(value)
    if (!parsed.success) {
      throw new IncusError('Invalid Incus rootfs image project.', 'VALIDATION_ERROR', {
        validation: z.treeifyError(parsed.error),
      })
    }
    return parsed.data
  }

  private parsePin(value: unknown, context: string): CapsuleRootfsImagePin {
    const parsed = CapsuleRootfsImagePinSchema.safeParse(value)
    if (!parsed.success) {
      throw new IncusError(`Invalid ${context}.`, 'VALIDATION_ERROR', {
        validation: z.treeifyError(parsed.error),
      })
    }
    return parsed.data
  }
}
