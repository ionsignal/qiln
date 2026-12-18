import { CapsuleOperationType, type CapsuleBlueprintPin, type CapsuleVolumeSourcePins } from '@qiln/core/server'
import { IncusError } from '../../../../errors'
import { consumerSource, type SeedUse } from '../../../seed'
import { createOperationRequestHash } from '../shared/requestHash'
import type { VolumeSourceRef } from '../../resource/types'
import type { CapsuleSnapshotRecord } from '../../snapshot/types'
import type { CapsuleCreateSubmissionInput, CapsuleForkSubmissionInput } from './types'

type ForkIntent = Pick<CapsuleForkSubmissionInput, 'actor' | 'name' | 'snapshotId'>

type CreateIntent = Pick<
  CapsuleCreateSubmissionInput,
  'actor' | 'name' | 'blueprintName' | 'blueprintDigest' | 'cpu' | 'memory'
>

export type VolumeSourceEntry = readonly [volumeName: string, ref: VolumeSourceRef]

/**
 * The ledger discriminator is create in both cases. Its request hash also
 * binds the creation path, including the exact fork origin when applicable.
 *
 * Build selection is an acceptance result, not a caller-supplied intent.
 */
export function requestHash(input: CreateIntent | ForkIntent) {
  const identity = {
    operationType: CapsuleOperationType.CREATE,
    actor: input.actor,
    name: input.name,
  }
  if ('snapshotId' in input) {
    return createOperationRequestHash({ ...identity, snapshotId: input.snapshotId }, 'capsule fork request')
  }
  return createOperationRequestHash(
    {
      ...identity,
      blueprintName: input.blueprintName,
      blueprintDigest: input.blueprintDigest,
      cpu: input.cpu,
      memory: input.memory,
    },
    'capsule create request',
  )
}

/**
 * Explicit Blueprint clones are independent of Worker-managed recipe builds.
 */
export function blueprintSources(blueprint: CapsuleBlueprintPin, pool: string): VolumeSourceEntry[] {
  return blueprint.blueprint.provisioning.volumes.flatMap((volume): VolumeSourceEntry[] =>
    volume.type === 'clone'
      ? [[volume.name, { project: 'default', pool, volume: volume.source.volume, snapshot: volume.source.snapshot }]]
      : [],
  )
}

export function forkSources(snapshot: CapsuleSnapshotRecord): VolumeSourceEntry[] {
  return snapshot.resources.map(resource => [
    resource.blueprintVolumeName,
    {
      project: resource.project,
      pool: resource.pool,
      volume: resource.sourceVolume,
      snapshot: resource.snapshotName,
    },
  ])
}

/**
 * The committed graph supplies provider identities, not capture timestamps.
 * The provider driver separately verifies each accepted creation timestamp
 * before attempting any mutation.
 */
export function assertSources(
  operationId: string,
  pool: string,
  pins: CapsuleVolumeSourcePins,
  expected: readonly VolumeSourceEntry[],
): void {
  if (Object.keys(pins).length !== expected.length) {
    throw new IncusError('Capsule volume sources do not cover exactly the required volumes.', 'CONFLICT', {
      operationId,
    })
  }
  for (const [name, source] of expected) {
    const pin = pins[name]
    if (
      !Object.hasOwn(pins, name) ||
      pin.project !== source.project ||
      pin.pool !== pool ||
      pin.pool !== source.pool ||
      pin.volume !== source.volume ||
      pin.snapshot !== source.snapshot
    ) {
      throw new IncusError('Pinned volume source does not match its accepted creation path.', 'CONFLICT', {
        operationId,
        volumeName: name,
      })
    }
  }
}

/**
 * Combining sources is deliberately pure. Planning, fencing, completion and
 * classification must all reconstruct the same effective volume identities.
 */
export function effectiveSources(pins: CapsuleVolumeSourcePins, seed: SeedUse | null): CapsuleVolumeSourcePins {
  if (!seed) {
    return pins
  }
  const { binding } = seed
  if (Object.hasOwn(pins, binding.volumeName)) {
    throw new IncusError('A recipe installation volume cannot have an accepted ordinary clone source.', 'CONFLICT', {
      operationId: binding.operationId,
      volumeName: binding.volumeName,
    })
  }
  if (binding.role === 'builder' || binding.sourcePin === null) {
    return pins
  }
  return {
    ...pins,
    [binding.volumeName]: consumerSource(seed),
  }
}
