import { and, asc, eq, isNull } from 'drizzle-orm'
import type { CapsuleBlueprint, CapsuleTables, CapsuleTransaction } from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { IncusError } from '../../../errors'
import type { IncusDeviceMap } from '../../../incus/client'
import type { IncusGpu } from '../../../incus/client/resources'

const NVIDIA_VENDOR_ID = '10de'

/**
 * Number of GPUs the Blueprint requests.
 */
export function gpuCount(blueprint: CapsuleBlueprint): number {
  return blueprint.runtime.accelerator?.count ?? 0
}

/**
 * The first `count` free NVIDIA cards in PCI address order, or null when fewer
 * are free. The order only makes the choice deterministic.
 */
export function pickGpus(
  count: number,
  inventory: readonly IncusGpu[],
  occupied: ReadonlySet<string> = new Set(),
): string[] | null {
  const free = inventory
    .filter(card => card.vendorId === NVIDIA_VENDOR_ID && !occupied.has(card.pciAddress))
    .map(card => card.pciAddress)
    .sort()
  return free.length < count ? null : free.slice(0, count)
}

/**
 * Same names every start, so a new assignment always replaces the previous one.
 */
export function gpuDevices(pciAddresses: readonly string[]): IncusDeviceMap {
  return Object.fromEntries(
    pciAddresses.map((pciAddress, index) => [`gpu${index}`, { type: 'gpu', gputype: 'physical', pci: pciAddress }]),
  )
}

/**
 * Assigns free cards of the given inventory to a capsule in the caller's
 * start-acceptance transaction. The partial unique index decides a concurrent
 * race, and a lost race rolls the whole acceptance back.
 */
export async function reserveGpus<TDatabase extends PostgresJsDatabase>(
  tx: CapsuleTransaction<TDatabase>,
  tables: CapsuleTables,
  inventory: readonly IncusGpu[],
  capsule: Pick<CapsuleTables['capsules']['$inferSelect'], 'id' | 'blueprintPin'>,
  operationId: string,
): Promise<void> {
  const count = gpuCount(capsule.blueprintPin.blueprint)
  if (count === 0) {
    return
  }
  const assignments = tables.capsuleGpuAssignments
  const held = await tx
    .select({ pciAddress: assignments.pciAddress })
    .from(assignments)
    .where(isNull(assignments.releasedAt))
  const matched = pickGpus(count, inventory, new Set(held.map(row => row.pciAddress)))
  if (matched === null) {
    throw new IncusError(
      'Not enough free GPUs for the capsule accelerator requirement.',
      'CONFLICT',
      { capsuleId: capsule.id, count },
      'GPU_UNAVAILABLE',
    )
  }
  const inserted = await tx
    .insert(assignments)
    .values(matched.map(pciAddress => ({ capsuleId: capsule.id, operationId, pciAddress })))
    .onConflictDoNothing()
    .returning({ id: assignments.id })
  if (inserted.length !== matched.length) {
    throw new IncusError(
      'A GPU was assigned to another capsule concurrently.',
      'CONFLICT',
      { capsuleId: capsule.id },
      'GPU_UNAVAILABLE',
    )
  }
}

/**
 * Callers release only after a proven-offline outcome.
 */
export async function releaseGpus<TDatabase extends PostgresJsDatabase>(
  tx: CapsuleTransaction<TDatabase>,
  tables: CapsuleTables,
  capsuleId: string,
): Promise<void> {
  const assignments = tables.capsuleGpuAssignments
  await tx
    .update(assignments)
    .set({ releasedAt: new Date() })
    .where(and(eq(assignments.capsuleId, capsuleId), isNull(assignments.releasedAt)))
}

export async function assignedGpus<TDatabase extends PostgresJsDatabase>(
  tx: CapsuleTransaction<TDatabase>,
  tables: CapsuleTables,
  capsuleId: string,
): Promise<string[]> {
  const assignments = tables.capsuleGpuAssignments
  const rows = await tx
    .select({ pciAddress: assignments.pciAddress })
    .from(assignments)
    .where(and(eq(assignments.capsuleId, capsuleId), isNull(assignments.releasedAt)))
    .orderBy(asc(assignments.pciAddress))
  return rows.map(row => row.pciAddress)
}
