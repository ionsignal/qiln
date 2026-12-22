import {
  CapsuleDetailSchema,
  CapsuleListOutputSchema,
  CapsuleRouteHostSchema,
  CapsuleRouteVerificationEvidenceSchema,
  createCapsuleBlueprintReference,
  createCapsuleRouteApplicationPin,
  digestCapsuleRouteConfiguration,
  toCapsuleFailure,
  toNullableIsoTimestamp,
  toOperationSummary,
  verifyCapsuleRouteApplicationPin,
  type CapsuleDetail,
  type CapsuleListOutput,
  type CapsulePinnedManifest,
  type CapsulePreview,
  type CapsuleStorageBoundary,
  type CapsuleTables,
} from '@qiln/core/server'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { IncusError } from '../../../errors'
import { toCapsuleState } from '../operations/shared'
import { gpuCount } from '../placement'
import { readPins, type CapsulePins } from '../pins'
import { PreviewPlanner } from '../routing/preview/plan'
import type { CapsuleReadStore } from './store'
import type { CapsuleReadScope, CapsuleRow, PreviewRow } from './types'
import type { PreviewUrl } from './url'

/**
 * Capsule projections use only durable, consistently read evidence. They do not
 * inspect provider health or infer anatomy from the mutable catalog. Runtime
 * state and address are maintained by the runtime reconciler.
 */
export class CapsuleReadService<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  private readonly planner = new PreviewPlanner()

  constructor(
    private readonly store: CapsuleReadStore<TDatabase, TTables>,
    private readonly urls: PreviewUrl,
  ) {}

  public async list(ownerId: string): Promise<CapsuleListOutput> {
    return await this.store.read(async tx => {
      const scopes = await this.store.list(tx, ownerId)
      return CapsuleListOutputSchema.parse(
        scopes.map(scope => this.summarize(scope, scope.previews.length === 0 ? null : readPins(scope.capsule))),
      )
    })
  }

  public async detail(ownerId: string, capsuleId: string): Promise<CapsuleDetail> {
    return await this.store.read(async tx => {
      const scope = await this.store.detail(tx, ownerId, capsuleId)
      const pins = readPins(scope.capsule)
      return CapsuleDetailSchema.parse({
        ...this.summarize(scope, pins),
        manifest: this.manifest(scope.capsule, pins),
      })
    })
  }

  /**
   * Runtime error columns can outlive the error state, so only a capsule whose
   * runtime is currently in error projects its failure.
   */
  private summarize(scope: CapsuleReadScope, pins: CapsulePins | null) {
    const { capsule } = scope
    return {
      capsule: toCapsuleState(capsule),
      runtimeFailure:
        capsule.runtimeStatus === 'error' ? toCapsuleFailure(capsule.runtimeErrorCode, capsule.runtimeErrorAt) : null,
      previews: pins === null ? [] : this.previews(scope, pins),
      operation: scope.operation === null ? null : toOperationSummary(scope.operation),
      outcome: scope.outcome === null ? null : toOperationSummary(scope.outcome),
    }
  }

  private manifest(capsule: CapsuleRow, pins: CapsulePins): CapsulePinnedManifest {
    const blueprint = pins.blueprint.blueprint
    const gpus = gpuCount(blueprint)
    const storageBoundaries = blueprint.provisioning.volumes.map<CapsuleStorageBoundary>(volume => {
      const boundary = {
        name: volume.name,
        mountPath: volume.mount_path,
        readonly: volume.readonly,
      }
      if (volume.type === 'bind') {
        return {
          ...boundary,
          kind: 'bind',
          versioning: 'external',
        }
      }
      if (volume.type === 'clone') {
        return {
          ...boundary,
          kind: 'clone',
          versioning: 'versioned',
        }
      }
      return {
        ...boundary,
        kind: 'empty',
        versioning: volume.versioned ? 'versioned' : 'unversioned',
      }
    })
    return {
      blueprint: createCapsuleBlueprintReference(pins.blueprint),
      rootfsImageFingerprint: pins.rootfsImagePin.fingerprint,
      cpu: capsule.cpu,
      memory: capsule.memory,
      gpu: {
        configured: gpus > 0,
        deviceCount: gpus,
      },
      applicationCount: blueprint.applications.length,
      storageBoundaries,
    }
  }

  private previews(scope: CapsuleReadScope, pins: CapsulePins): CapsulePreview[] {
    const blueprint = createCapsuleBlueprintReference(pins.blueprint)
    return scope.previews.map(preview => {
      const application = verifyCapsuleRouteApplicationPin(preview.applicationPin)
      const historical = pins.blueprint.blueprint.applications.find(
        candidate => candidate.name === preview.applicationName,
      )
      if (
        !historical ||
        application.application.name !== preview.applicationName ||
        createCapsuleRouteApplicationPin({
          schemaVersion: application.schemaVersion,
          blueprint,
          application: historical,
        }).digest !== application.digest
      ) {
        throw new IncusError('Preview application does not match the capsule pins.', 'CONFLICT', {
          previewId: preview.id,
          capsuleId: scope.capsule.id,
        })
      }
      let previewUrl: string | null = null
      if (preview.status === 'active') {
        this.assertActiveEvidence(preview)
        if (this.canOpenPreview(scope, preview)) {
          previewUrl = this.urls.create(preview.host, application.application.entrypoint)
        }
      }
      return {
        previewUrl,
        id: preview.id,
        applicationName: preview.applicationName,
        status: preview.status,
        verifiedAt: toNullableIsoTimestamp(preview.verifiedAt, 'verifiedAt'),
        failure: toCapsuleFailure(preview.failureCode, preview.failureAt),
      }
    })
  }

  private canOpenPreview({ capsule }: CapsuleReadScope, preview: PreviewRow): boolean {
    return (
      capsule.lifecycleStatus === 'active' &&
      capsule.destroyedAt === null &&
      capsule.runtimeStatus === 'online' &&
      capsule.runtimeIp !== null &&
      preview.currentRuntimeIp === capsule.runtimeIp &&
      preview.withdrawalRequestedAt === null
    )
  }

  private assertActiveEvidence(preview: PreviewRow): void {
    if (
      preview.currentRuntimeIp === null ||
      preview.pendingRuntimeIp !== null ||
      preview.pendingConfigurationDigest !== null ||
      preview.pendingConfiguration !== null ||
      preview.applyIntentAt !== null ||
      preview.removeIntentAt !== null ||
      preview.currentConfiguration === null ||
      preview.currentConfigurationDigest === null ||
      preview.appliedAt === null ||
      preview.verificationIntentAt === null ||
      preview.verifiedAt === null ||
      preview.failureCode !== null ||
      preview.failureMessage !== null ||
      preview.failureDetails !== null ||
      preview.failureAt !== null
    ) {
      throw new IncusError('Active preview does not have complete routing evidence.', 'CONFLICT', {
        previewId: preview.id,
        capsuleId: preview.capsuleId,
      })
    }
    CapsuleRouteHostSchema.parse(preview.host)
    const evidence = CapsuleRouteVerificationEvidenceSchema.parse(preview.verificationEvidence)
    const plan = this.planner.create(preview, preview.currentRuntimeIp)
    const digest = digestCapsuleRouteConfiguration(preview.currentConfiguration)
    const appliedAt = preview.appliedAt.getTime()
    const intentAt = preview.verificationIntentAt.getTime()
    const verifiedAt = preview.verifiedAt.getTime()
    if (
      digest !== preview.currentConfigurationDigest ||
      digest !== plan.configurationDigest ||
      evidence.configurationDigest !== digest ||
      !evidence.upstreamVerified ||
      !evidence.routeVerified ||
      new Date(evidence.verifiedAt).getTime() !== verifiedAt ||
      intentAt < appliedAt ||
      verifiedAt < intentAt
    ) {
      throw new IncusError('Active preview verification does not match its current route configuration.', 'CONFLICT', {
        previewId: preview.id,
        capsuleId: preview.capsuleId,
      })
    }
  }
}
