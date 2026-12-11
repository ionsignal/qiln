import { z } from 'zod'
import { IncusError } from '../../errors'
import type { IIncusTransport } from './types'

const PoolResourcesSchema = z
  .object({
    space: z.object({
      used: z.number().nonnegative(),
      total: z.number().positive(),
    }),
  })
  .loose()

/**
 * Incus also lists USB cards, which have no PCI address and cannot be assigned.
 */
const HostResourcesSchema = z
  .object({
    gpu: z
      .object({
        cards: z.array(
          z
            .object({
              pci_address: z.string().optional(),
              vendor_id: z.string().default(''),
              product: z.string().default('unknown'),
            })
            .loose(),
        ),
      })
      .loose()
      .optional(),
  })
  .loose()

export interface IncusPoolCapacity {
  usedBytes: number
  totalBytes: number
}

export interface IncusGpu {
  pciAddress: string
  vendorId: string
  product: string
}

/**
 * Read-only access to host resources: storage pool capacity and GPU inventory.
 * Neither is project-scoped.
 */
export class IncusResourcesClient {
  constructor(private readonly transport: IIncusTransport) {}

  public async capacity(pool: string): Promise<IncusPoolCapacity> {
    const { data } = await this.transport.read(`/storage-pools/${encodeURIComponent(pool)}/resources`, 'GET')
    const parsed = PoolResourcesSchema.safeParse(data)
    if (!parsed.success) {
      throw new IncusError(
        'Failed to parse Incus storage pool capacity metadata',
        'VALIDATION_ERROR',
        z.treeifyError(parsed.error),
      )
    }
    return {
      usedBytes: parsed.data.space.used,
      totalBytes: parsed.data.space.total,
    }
  }

  public async gpus(): Promise<IncusGpu[]> {
    const { data } = await this.transport.read('/resources', 'GET')
    const parsed = HostResourcesSchema.safeParse(data)
    if (!parsed.success) {
      throw new IncusError(
        'Failed to parse Incus host resource metadata',
        'VALIDATION_ERROR',
        z.treeifyError(parsed.error),
      )
    }
    return (parsed.data.gpu?.cards ?? []).flatMap(card =>
      card.pci_address === undefined
        ? []
        : [{ pciAddress: card.pci_address, vendorId: card.vendor_id, product: card.product }],
    )
  }
}
