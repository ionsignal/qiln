import { randomUUID } from 'node:crypto'
import { and, eq, getColumns, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm'
import {
  isRecord,
  digestSeedBuild,
  verifySeedRecipeBundle,
  CapsuleVolumePinSchema,
  type CapsulePersistence,
  type CapsulePlacementPin,
  type CapsuleTables,
  type CapsuleTransaction,
  type SeedBuildStatus,
  type SeedRecipeBundle,
} from '@qiln/core/server'
import { IncusError } from '../../errors'
import { lockOperation, lockResources } from '../capsule/locks'
import { assertOperationLedger } from '../capsule/operations/shared'
import { readPins, readPlacement } from '../capsule/pins'
import { capsuleInstanceName, capsuleVolumeName } from '../capsule/resource/identity'
import { parseInstanceResourceMetadata, parseVolumeResourceMetadata } from '../capsule/resource/metadata'
import { assertBuild, assertPublishedSource, consumerSource, publishedSource, seedRequirement, seedStorage } from './identity'
import type {
  SeedBinding,
  SeedBuild,
  SeedBuildRow,
  SeedCapsule,
  SeedFailure,
  SeedInstallation,
  SeedPublicationSource,
  SeedPublicationTransition,
  SeedRequirement,
  SeedUse,
} from './types'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'

type BuildUpdate = Partial<
  Pick<
    SeedBuildRow,
    | 'status'
    | 'installationOperationId'
    | 'installedAt'
    | 'copySource'
    | 'copyIntentAt'
    | 'volumeCreatedAt'
    | 'copiedAt'
    | 'snapshotIntentAt'
    | 'sourcePin'
    | 'publishedAt'
  >
>

/**
 * Avoid loading the installation bundle during consumer reads, publication
 * accounting and capsule failure classification.
 */
function buildColumns(table: CapsuleTables['seedBuilds']) {
  const { files: _files, ...columns } = getColumns(table)
  return columns
}

function conflict(message: string, operationId: string, buildId?: string): never {
  throw new IncusError(message, 'CONFLICT', {
    operationId,
    ...(buildId === undefined ? {} : { buildId }),
  })
}

function assertBinding(
  use: SeedUse,
  requirement: SeedRequirement,
  placement: CapsulePlacementPin,
  operationId: string,
): void {
  const { binding, build } = use
  assertBuild(build, requirement, placement)
  if (
    binding.operationId !== operationId ||
    binding.buildId !== build.id ||
    binding.volumeName !== requirement.recipe.volume ||
    (binding.role === 'builder') !== (build.builderOperationId === operationId)
  ) {
    conflict('Seed binding contradicts its create operation.', operationId, build.id)
  }
  if (binding.role === 'builder') {
    if (
      binding.sourcePin !== null ||
      binding.resolvedAt !== null ||
      build.volumeQuotaBytes !== placement.volumeQuotaBytes
    ) {
      conflict('Seed builder cannot consume its own publication.', operationId, build.id)
    }
  } else if (binding.sourcePin !== null) {
    consumerSource(use)
  } else if (binding.role !== 'waiter' || binding.resolvedAt !== null) {
    conflict('Seed consumer has incomplete resolution evidence.', operationId, build.id)
  }
  if (binding.personalizationIntentAt !== null) {
    publishedSource(build)
    if (binding.role !== 'builder') {
      consumerSource(use)
    }
  }
}

/**
 * Owns reservation, binding resolution and publication accounting.
 *
 * Admission uses the caller's create transaction. Subsequent writes acquire
 * capsule → operation → binding → build before inspecting builder resources.
 * No provider call runs inside a PostgreSQL transaction.
 */
export class SeedStore<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  constructor(private readonly persistence: CapsulePersistence<TDatabase, TTables>) {}

  /**
   * Selects or reserves a build in the same transaction that accepts creation.
   * The advisory lock serializes selection of an absent identity. The partial
   * unique index remains the database-enforced exclusivity guarantee.
   */
  public async bind(
    tx: CapsuleTransaction<TDatabase>,
    operationId: string,
    capsule: SeedCapsule,
    bundle: SeedRecipeBundle,
  ): Promise<SeedUse> {
    const { seedBuilds, capsuleSeedBindings } = this.persistence.tables
    const { blueprint, rootfsImagePin } = readPins(capsule)
    const placement = readPlacement(capsule)
    const requirement = seedRequirement(blueprint, rootfsImagePin)
    if (!requirement) {
      conflict('A seed reservation requires a reviewed recipe.', operationId)
    }
    const reviewed = verifySeedRecipeBundle(bundle.files, requirement.recipe)
    if (
      reviewed.manifest.platform.image_fingerprint !== requirement.identity.imageFingerprint ||
      reviewed.manifest.platform.architecture !== requirement.identity.architecture
    ) {
      conflict('The reviewed recipe is incompatible with the installation image.', operationId)
    }
    const digest = digestSeedBuild(requirement.identity)
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`qiln:seed:${digest}`}, 0))`)
    const [existing] = await tx
      .select(buildColumns(seedBuilds))
      .from(seedBuilds)
      .where(and(eq(seedBuilds.digest, digest), ne(seedBuilds.status, 'failed')))
      .for('update')
      .limit(1)
    const now = new Date()
    let build: SeedBuild
    let role: SeedBinding['role']
    if (existing) {
      assertBuild(existing, requirement, placement)
      if (existing.status === 'cleanup_required') {
        conflict('The shared seed requires explicit recovery before reuse.', operationId, existing.id)
      }
      build = existing
      role = existing.status === 'ready' ? 'hit' : 'waiter'
    } else {
      const id = randomUUID()
      const [created] = await tx
        .insert(seedBuilds)
        .values({
          id,
          builderOperationId: operationId,
          digest,
          identity: requirement.identity,
          files: reviewed.files,
          ...seedStorage(id, placement),
          acceptedAt: now,
        })
        .returning(buildColumns(seedBuilds))
      if (!created) {
        conflict('Failed to reserve the shared seed build.', operationId)
      }
      build = created
      role = 'builder'
    }
    const [binding] = await tx
      .insert(capsuleSeedBindings)
      .values({
        operationId,
        buildId: build.id,
        volumeName: requirement.recipe.volume,
        role,
        acceptedAt: now,
        sourcePin: role === 'hit' ? publishedSource(build) : null,
        resolvedAt: role === 'hit' ? now : null,
      })
      .returning()
    if (!binding) {
      conflict('Failed to bind capsule creation to its seed build.', operationId, build.id)
    }
    const use = { binding, build }
    assertBinding(use, requirement, placement, operationId)
    return use
  }

  /**
   * The caller already holds the capsule and operation locks.
   */
  public async read(
    tx: CapsuleTransaction<TDatabase>,
    operationId: string,
    capsule: SeedCapsule,
  ): Promise<SeedUse | null> {
    const { seedBuilds, capsuleSeedBindings } = this.persistence.tables
    const { blueprint, rootfsImagePin } = readPins(capsule)
    const requirement = seedRequirement(blueprint, rootfsImagePin)
    const [binding] = await tx
      .select()
      .from(capsuleSeedBindings)
      .where(eq(capsuleSeedBindings.operationId, operationId))
      .for('update')
      .limit(1)
    if (!requirement) {
      if (binding) {
        conflict('Ordinary capsule creation carries an undeclared seed binding.', operationId, binding.buildId)
      }
      return null
    }
    if (!binding) {
      conflict('Recipe-backed capsule creation has no seed binding.', operationId)
    }
    const [build] = await tx
      .select(buildColumns(seedBuilds))
      .from(seedBuilds)
      .where(eq(seedBuilds.id, binding.buildId))
      .for('update')
      .limit(1)
    if (!build) {
      conflict('The bound seed build no longer exists.', operationId, binding.buildId)
    }
    const use = { binding, build }
    assertBinding(use, requirement, readPlacement(capsule), operationId)
    return use
  }

  public async status(buildId: string): Promise<SeedBuildStatus> {
    const builds = this.persistence.tables.seedBuilds
    const [build] = await this.persistence.db
      .select({ status: builds.status })
      .from(builds)
      .where(eq(builds.id, buildId))
      .limit(1)
    if (!build) {
      throw new IncusError('The bound seed build no longer exists.', 'CONFLICT', { buildId })
    }
    return build.status
  }

  /**
   * Resolution is a write-once extension to the accepted input. A failed build
   * cannot redirect its waiters to another attempt with the same digest.
   */
  public async resolve(operationId: string, buildId: string): Promise<SeedUse> {
    return await this.persistence.db.transaction(async tx => {
      const { use, capsule } = await this.lock(tx, operationId, buildId, false)
      const { binding, build } = use
      if (
        binding.role !== 'waiter' ||
        binding.sourcePin !== null ||
        binding.resolvedAt !== null ||
        capsule.resourceInventoryDigest !== null
      ) {
        conflict('Seed source resolution requires an unresolved waiting create.', operationId, buildId)
      }
      const source = publishedSource(build)
      const bindings = this.persistence.tables.capsuleSeedBindings
      const [resolved] = await tx
        .update(bindings)
        .set({ sourcePin: source, resolvedAt: new Date() })
        .where(
          and(
            eq(bindings.operationId, operationId),
            eq(bindings.buildId, buildId),
            eq(bindings.role, 'waiter'),
            isNull(bindings.sourcePin),
            isNull(bindings.resolvedAt),
          ),
        )
        .returning()
      if (!resolved) {
        conflict('Seed source resolution conflicted with another transition.', operationId, buildId)
      }
      return { binding: resolved, build }
    })
  }

  /**
   * Only the originating fenced create can reload installation files. A
   * consumer never executes the recipe, even when its Blueprint declares one.
   */
  public async installation(operationId: string, buildId: string): Promise<SeedInstallation> {
    return await this.persistence.db.transaction(async tx => {
      const { use, capsule } = await this.lock(tx, operationId, buildId, true)
      const { binding, build } = use
      if (binding.role !== 'builder' || build.status !== 'building' || build.installedAt !== null) {
        conflict('The seed build is not eligible for installation.', operationId, buildId)
      }
      await this.builderSource(tx, capsule, use)
      const builds = this.persistence.tables.seedBuilds
      const [record] = await tx
        .select({ files: builds.files })
        .from(builds)
        .where(eq(builds.id, buildId))
        .limit(1)
      const recipe = capsule.blueprintPin.blueprint.recipe
      if (!record || !recipe) {
        conflict('The accepted installation bundle is missing.', operationId, buildId)
      }
      const bundle = verifySeedRecipeBundle(record.files, recipe)
      if (
        bundle.manifest.platform.image_fingerprint !== build.identity.imageFingerprint ||
        bundle.manifest.platform.architecture !== build.identity.architecture
      ) {
        conflict('The accepted installation bundle contradicts its platform pin.', operationId, buildId)
      }
      return { build, bundle }
    })
  }

  public async source(operationId: string, buildId: string): Promise<SeedPublicationSource> {
    return await this.persistence.db.transaction(async tx => {
      const { use, capsule } = await this.lock(tx, operationId, buildId, true)
      if (
        use.binding.role !== 'builder' ||
        use.build.status !== 'building' ||
        use.build.installedAt === null ||
        use.build.copyIntentAt !== null
      ) {
        conflict('Seed publication requires a confirmed installation.', operationId, buildId)
      }
      return await this.builderSource(tx, capsule, use)
    })
  }

  /**
   * Each intent commits before the corresponding provider call. A later
   * process may classify these records but cannot resume publication.
   */
  public async record(
    operationId: string,
    buildId: string,
    transition: SeedPublicationTransition,
  ): Promise<SeedBuild> {
    return await this.persistence.db.transaction(async tx => {
      const { use, capsule } = await this.lock(tx, operationId, buildId, true)
      const { binding, build } = use
      if (binding.role !== 'builder' || binding.personalizationIntentAt !== null) {
        conflict('Only an unpersonalized builder may publish a seed.', operationId, buildId)
      }
      const now = new Date()
      let update: BuildUpdate
      switch (transition.kind) {
        case 'installed':
          if (build.status !== 'building' || build.installedAt !== null) {
            conflict('Seed installation has already been recorded.', operationId, buildId)
          }
          update = {
            installationOperationId: transition.installationOperationId,
            installedAt: now,
          }
          break
        case 'copy_intent': {
          if (build.status !== 'building' || build.installedAt === null || build.copyIntentAt !== null) {
            conflict('The seed build cannot enter publication.', operationId, buildId)
          }
          const expected = await this.builderSource(tx, capsule, use)
          const source = CapsuleVolumePinSchema.parse(transition.source)
          if (
            source.project !== expected.project ||
            source.pool !== expected.pool ||
            source.volume !== expected.volume
          ) {
            conflict('Seed publication source disagrees with the builder inventory.', operationId, buildId)
          }
          update = { status: 'publishing', copySource: source, copyIntentAt: now }
          break
        }
        case 'copied':
          if (build.status !== 'publishing' || build.copyIntentAt === null || build.copiedAt !== null) {
            conflict('Seed copy completion requires an outstanding copy intent.', operationId, buildId)
          }
          update = {
            volumeCreatedAt: CapsuleVolumePinSchema.shape.createdAt.parse(transition.volumeCreatedAt),
            copiedAt: now,
          }
          break
        case 'snapshot_intent':
          if (build.status !== 'publishing' || build.copiedAt === null || build.snapshotIntentAt !== null) {
            conflict('Seed snapshot intent requires a verified destination volume.', operationId, buildId)
          }
          update = { snapshotIntentAt: now }
          break
        case 'published':
          if (
            build.status !== 'publishing' ||
            build.snapshotIntentAt === null ||
            build.sourcePin !== null ||
            build.publishedAt !== null
          ) {
            conflict('Seed publication requires an outstanding snapshot intent.', operationId, buildId)
          }
          update = {
            status: 'ready',
            sourcePin: assertPublishedSource(build, transition.source),
            publishedAt: now,
          }
          break
      }
      const builds = this.persistence.tables.seedBuilds
      const [updated] = await tx
        .update(builds)
        .set(update)
        .where(
          and(
            eq(builds.id, buildId),
            eq(builds.builderOperationId, operationId),
            eq(builds.status, build.status),
          ),
        )
        .returning(buildColumns(builds))
      if (!updated) {
        conflict('Seed publication accounting conflicted with another transition.', operationId, buildId)
      }
      if (transition.kind === 'published') {
        publishedSource(updated)
      }
      return updated
    })
  }

  /**
   * Personalization is capsule-specific and can never change the shared
   * artifact. Builders and consumers both require committed publication.
   */
  public async personalize(operationId: string, buildId: string, phase: 'begin' | 'complete'): Promise<void> {
    await this.persistence.db.transaction(async tx => {
      const { use } = await this.lock(tx, operationId, buildId, true)
      const { binding, build } = use
      publishedSource(build)
      if (binding.role !== 'builder') {
        consumerSource(use)
      }
      if (
        binding.personalizedAt !== null ||
        (phase === 'begin') !== (binding.personalizationIntentAt === null)
      ) {
        conflict('Seed personalization evidence contradicts the requested transition.', operationId, buildId)
      }
      const bindings = this.persistence.tables.capsuleSeedBindings
      const now = new Date()
      const [updated] = await tx
        .update(bindings)
        .set(phase === 'begin' ? { personalizationIntentAt: now } : { personalizedAt: now })
        .where(
          and(
            eq(bindings.operationId, operationId),
            eq(bindings.buildId, buildId),
            isNull(bindings.personalizedAt),
          ),
        )
        .returning({ operationId: bindings.operationId })
      if (!updated) {
        conflict('Failed to record seed personalization evidence.', operationId, buildId)
      }
    })
  }

  /**
   * Called inside the originating create's failure transaction. A ready seed
   * is independent of every later capsule outcome and is never rewritten.
   */
  public async failBuilder(tx: CapsuleTransaction<TDatabase>, input: SeedFailure): Promise<void> {
    const builds = this.persistence.tables.seedBuilds
    const [build] = await tx
      .select(buildColumns(builds))
      .from(builds)
      .where(eq(builds.builderOperationId, input.operationId))
      .for('update')
      .limit(1)
    if (!build || build.status === 'ready') {
      return
    }
    if (build.status !== 'building' && build.status !== 'publishing') {
      conflict('A nonterminal create owns an already failed seed build.', input.operationId, build.id)
    }
    const safe = input.safe && build.copyIntentAt === null
    const details = input.error instanceof IncusError ? input.error.details : undefined
    const exitCode = isRecord(details) && typeof details.exitCode === 'number' ? details.exitCode : undefined
    const [updated] = await tx
      .update(builds)
      .set({
        status: safe ? 'failed' : 'cleanup_required',
        failedAt: new Date(),
        failureCode: safe ? 'SEED_BUILD_FAILED' : 'SEED_BUILD_CLEANUP_REQUIRED',
        failureMessage: safe ? 'Seed installation failed.' : 'Seed build requires explicit recovery.',
        failureDetails: {
          operationId: input.operationId,
          phase: input.phase,
          abandoned: input.abandoned,
          installed: build.installedAt !== null,
          copyIntentRecorded: build.copyIntentAt !== null,
          copyConfirmed: build.copiedAt !== null,
          snapshotIntentRecorded: build.snapshotIntentAt !== null,
          ...(exitCode === undefined ? {} : { exitCode }),
        },
      })
      .where(and(eq(builds.id, build.id), eq(builds.status, build.status)))
      .returning({ id: builds.id })
    if (!updated) {
      conflict('Failed to classify the originating seed build.', input.operationId, build.id)
    }
  }

  /**
   * Destroy must hold the capsule lock before calling this guard. A publication
   * may still depend on the builder's source after a timeout or process loss.
   */
  public async assertDestroyable(tx: CapsuleTransaction<TDatabase>, capsuleId: string): Promise<void> {
    const { seedBuilds, capsuleOperations } = this.persistence.tables
    const [unresolved] = await tx
      .select({ id: seedBuilds.id })
      .from(seedBuilds)
      .innerJoin(capsuleOperations, eq(capsuleOperations.id, seedBuilds.builderOperationId))
      .where(
        and(
          eq(capsuleOperations.capsuleId, capsuleId),
          inArray(seedBuilds.status, ['publishing', 'cleanup_required']),
          isNotNull(seedBuilds.copyIntentAt),
        ),
      )
      .limit(1)
    if (unresolved) {
      throw new IncusError('Capsule destruction is blocked by an unresolved seed publication.', 'CONFLICT', {
        capsuleId,
        buildId: unresolved.id,
      })
    }
  }

  private async lock(
    tx: CapsuleTransaction<TDatabase>,
    operationId: string,
    buildId: string,
    providerIntent: boolean,
  ): Promise<{ use: SeedUse; capsule: SeedCapsule }> {
    const { operation, capsule } = await lockOperation<TDatabase>(
      tx,
      this.persistence.tables,
      operationId,
      'create',
    )
    assertOperationLedger(
      operation,
      { status: 'running', intent: providerIntent ? 'recorded' : 'absent' },
      'Seed accounting requires its exact running create fence.',
    )
    if (
      capsule.lifecycleStatus !== 'provisioning' ||
      (providerIntent && capsule.resourceInventoryDigest === null)
    ) {
      conflict('Seed accounting requires its exact running create fence.', operationId, buildId)
    }
    const use = await this.read(tx, operationId, capsule)
    if (!use || use.build.id !== buildId) {
      conflict('Seed accounting does not match the accepted build attempt.', operationId, buildId)
    }
    return { use, capsule }
  }

  /**
   * Publication may read only the original application volume, after both it
   * and the minimal instance have confirmed durable creation outcomes.
   */
  private async builderSource(
    tx: CapsuleTransaction<TDatabase>,
    capsule: SeedCapsule,
    { binding, build }: SeedUse,
  ): Promise<SeedPublicationSource> {
    const resources = await lockResources<TDatabase>(tx, this.persistence.tables, capsule.id)
    const instance = resources.find(resource => resource.resourceType === 'incus_instance')
    const application = resources.find(resource => resource.blueprintVolumeName === binding.volumeName)
    if (
      !instance ||
      !application ||
      application.resourceType !== 'zfs_volume' ||
      [instance, application].some(
        resource =>
          resource.ownerId !== capsule.ownerId ||
          resource.capsuleId !== capsule.id ||
          resource.createdByOperationId !== binding.operationId ||
          resource.lastOperationId !== binding.operationId ||
          resource.provider !== 'incus' ||
          resource.status !== 'created' ||
          resource.cleanupPolicy !== 'delete_with_capsule' ||
          resource.failureCode !== null ||
          resource.failureMessage !== null ||
          resource.failureDetails !== null,
      )
    ) {
      conflict('Seed installation resources lack confirmed ownership.', binding.operationId, build.id)
    }
    const runtime = parseInstanceResourceMetadata(instance.metadata)
    const volume = parseVolumeResourceMetadata(application.metadata)
    const project = `user-${capsule.ownerId}`
    if (
      runtime.namespace !== project ||
      runtime.instanceName !== capsuleInstanceName(capsule.id) ||
      volume.namespace !== project ||
      volume.pool !== build.pool ||
      volume.volumeName !== capsuleVolumeName(capsule.id, binding.volumeName) ||
      volume.mountPath !== build.identity.mountPath ||
      !volume.versioned ||
      volume.source !== null
    ) {
      conflict('Seed installation source does not match the accepted capsule.', binding.operationId, build.id)
    }
    if (
      resources.some(
        resource =>
          resource.id !== instance.id &&
          resource.id !== application.id &&
          resource.resourceType !== 'incus_project' &&
          resource.status !== 'planned',
      )
    ) {
      conflict('Seed installation cannot use an already personalized capsule.', binding.operationId, build.id)
    }
    return {
      project,
      pool: volume.pool,
      volume: volume.volumeName,
      instanceName: runtime.instanceName,
    }
  }
}
