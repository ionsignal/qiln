import { createCapsuleBlueprintReference, createCapsuleRouteApplicationPin, digestCapsuleRouteConfiguration } from '@qiln/core/server'
import {
  CaddyError,
  CaddyMutationOutcome,
  type CaddyClient,
  type CaddyManagedRouteEntry,
  type CaddyRoutesState,
} from '../../../../caddy'
import { IncusError } from '../../../../errors'
import { recoverApply, recoverRemoval } from './recovery'
import { previewRouteId, type PreviewHost } from './host'
import type { CapsulePreviewEventPublisher } from '../../events'
import type { PreviewPlanner } from './plan'
import type { PreviewProbe, ProbeFailure } from './probe'
import type { PreviewRepository } from './store'
import type { PreviewCapsule, PreviewPlan, PreviewRecord } from './types'

interface ApplyRecoveryResult {
  preview: PreviewRecord
  continueReconciliation: boolean
}

export interface PreviewRouteControllerDependencies {
  store: PreviewRepository
  host: PreviewHost
  planner: PreviewPlanner
  probe: PreviewProbe
  caddy: CaddyClient
  events: CapsulePreviewEventPublisher
}

/**
 * Reconciles one capsule and its application previews against Caddy.
 */
export class PreviewRouteController {
  constructor(private readonly dependencies: PreviewRouteControllerDependencies) {}

  public async reconcile(capsule: PreviewCapsule, existing: readonly PreviewRecord[]): Promise<void> {
    if (capsule.operationBlocked) {
      return
    }
    const { runtimeIp } = capsule
    const withdrawalRequested = existing.some(preview => preview.withdrawalRequestedAt !== null)
    try {
      if (
        capsule.lifecycleStatus !== 'active' ||
        capsule.runtimeStatus !== 'online' ||
        runtimeIp === null ||
        withdrawalRequested
      ) {
        const previews = withdrawalRequested
          ? await this.dependencies.store.withdraw(capsule.ownerId, capsule.id)
          : existing
        for (const preview of previews) {
          await this.withdraw(preview)
        }
        return
      }
      const pins = await this.dependencies.store.pins(capsule.id)
      const desiredApplications = new Set<string>()
      for (const application of pins.blueprint.blueprint.applications) {
        if (application.exposure !== 'proxy') {
          continue
        }
        desiredApplications.add(application.name)
        const existingPreview = existing.find(candidate => candidate.applicationName === application.name)
        let preview: PreviewRecord | undefined
        try {
          const applicationPin = createCapsuleRouteApplicationPin({
            schemaVersion: 1,
            blueprint: createCapsuleBlueprintReference(pins.blueprint),
            application,
          })
          const identity =
            existingPreview === undefined
              ? this.dependencies.host.create(capsule.id, application.name)
              : {
                  host: existingPreview.host,
                  providerRouteId: previewRouteId(capsule.id, application.name),
                }
          const admission = await this.dependencies.store.ensure(capsule, applicationPin, identity)
          if (admission.kind === 'skipped') {
            return
          }
          preview = admission.preview
          await this.reconcileRoute(preview, runtimeIp)
        } catch (error: unknown) {
          if (this.mutationNotAttempted(error)) {
            throw error
          }
          const persistedPreview = preview ?? existingPreview
          if (persistedPreview) {
            await this.requireCleanup(persistedPreview, error, {
              phase: 'plan_preview',
            })
            continue
          }
          console.warn(
            `[PreviewRouteController] Could not create preview for capsule '${capsule.id}' application '${application.name}'.`,
            error,
          )
        }
      }
      for (const preview of existing) {
        if (!desiredApplications.has(preview.applicationName)) {
          await this.withdraw(preview)
        }
      }
    } catch (error: unknown) {
      if (this.mutationNotAttempted(error)) {
        console.warn(
          `[PreviewRouteController] Caddy could not be used for capsule '${capsule.id}'. Skipping until the next pass.`,
          error,
        )
        return
      }
      for (const preview of existing) {
        await this.requireCleanup(preview, error, {
          phase: 'reconcile_capsule_previews',
        })
      }
    }
  }

  public async withdraw(preview: PreviewRecord): Promise<void> {
    if (preview.status === 'cleanup_required') {
      return
    }
    const state = await this.dependencies.caddy.routes.read()
    const observed = this.findRoute(state, preview.providerRouteId)
    const recovery = await this.recoverApplying(preview, observed)
    if (!recovery) {
      return
    }
    preview = recovery.preview
    if (preview.status === 'removing') {
      await this.recoverRemoving(preview, observed)
      return
    }
    if (!observed) {
      if (preview.status !== 'inactive') {
        this.publish(await this.dependencies.store.inactive(preview.id))
      }
      return
    }
    if (preview.status === 'inactive') {
      await this.requireCleanup(
        preview,
        new IncusError('Inactive preview retains an unaccounted Caddy route.', 'CONFLICT'),
        {
          phase: 'withdraw_inactive_preview',
        },
      )
      return
    }
    if (!this.matchesCurrent(observed, preview)) {
      await this.requireCleanup(
        preview,
        new IncusError('Caddy preview route cannot be matched to durable withdrawal authority.', 'CONFLICT'),
        {
          phase: 'prepare_preview_withdrawal',
        },
      )
      return
    }
    const removing = this.publish(await this.dependencies.store.removing(preview.id))
    try {
      const observedState = await this.dependencies.caddy.routes.delete(removing.providerRouteId, state)
      const remaining = this.findRoute(observedState, removing.providerRouteId)
      if (remaining) {
        await this.requireCleanup(
          removing,
          new IncusError('Caddy deletion returned while the preview route remained present.', 'CONFLICT'),
          {
            phase: 'verify_caddy_removal_readback',
          },
        )
        return
      }
      this.publish(await this.dependencies.store.inactive(removing.id))
    } catch (error: unknown) {
      await this.handleRemovalFailure(removing, error)
    }
  }

  private async reconcileRoute(preview: PreviewRecord, runtimeIp: string): Promise<void> {
    if (preview.status === 'cleanup_required' || preview.withdrawalRequestedAt !== null) {
      return
    }
    const plan = this.dependencies.planner.create(preview, runtimeIp)
    const state = await this.dependencies.caddy.routes.read()
    const observed = this.findRoute(state, preview.providerRouteId)
    const recovery = await this.recoverApplying(preview, observed)
    if (!recovery) {
      return
    }
    preview = recovery.preview
    if (!recovery.continueReconciliation || preview.withdrawalRequestedAt !== null) {
      return
    }
    if (!observed) {
      if (preview.status !== 'inactive') {
        preview = this.publish(await this.dependencies.store.inactive(preview.id))
      }
      await this.writeRoute(preview, plan, state, 'create')
      return
    }
    if (preview.status === 'inactive') {
      await this.requireCleanup(
        preview,
        new IncusError('Inactive preview retains an unaccounted Caddy route.', 'CONFLICT'),
        {
          phase: 'inspect_inactive_preview',
        },
      )
      return
    }
    if (!this.matchesCurrent(observed, preview)) {
      await this.requireCleanup(
        preview,
        new IncusError('Observed Caddy preview route does not match durable current configuration.', 'CONFLICT'),
        {
          phase: 'inspect_caddy_route',
        },
      )
      return
    }
    if (this.matchesPlan(observed, plan)) {
      await this.verify(preview, plan)
      return
    }
    await this.writeRoute(preview, plan, state, 'replace')
  }

  private async writeRoute(
    preview: PreviewRecord,
    plan: PreviewPlan,
    state: CaddyRoutesState,
    mode: 'create' | 'replace',
  ): Promise<void> {
    const upstream = await this.dependencies.probe.upstream(plan)
    if (upstream.kind !== 'ready') {
      if (mode === 'replace') {
        await this.degrade(preview, upstream, {
          phase: 'verify_desired_upstream_before_replace',
          plannedRuntimeIp: plan.runtimeIp,
        })
      } else if (upstream.kind !== 'refused') {
        console.warn(
          `[PreviewRouteController] Preview '${preview.id}' is waiting for its initial upstream.`,
          upstream,
        )
      }
      return
    }
    const admission = await this.dependencies.store.apply(preview.id, plan)
    if (admission.kind === 'skipped') {
      return
    }
    const applying = this.publish(admission.preview)
    let verifying: PreviewRecord
    try {
      const observedState = await (mode === 'create'
        ? this.dependencies.caddy.routes.create(plan.route, state)
        : this.dependencies.caddy.routes.replace(plan.route, state))
      const observed = this.findRoute(observedState, applying.providerRouteId)
      if (!observed || !this.matchesPlan(observed, plan)) {
        await this.requireCleanup(
          applying,
          new IncusError(`Caddy ${mode} returned without the expected preview route configuration.`, 'CONFLICT'),
          {
            phase: `verify_caddy_${mode}_readback`,
          },
        )
        return
      }
      verifying = this.publish(await this.dependencies.store.applied(applying.id))
    } catch (error: unknown) {
      await this.handleApplyFailure(applying, error)
      return
    }
    await this.verify(verifying, plan)
  }

  private async verify(preview: PreviewRecord, plan: PreviewPlan): Promise<void> {
    if (preview.status === 'removing') {
      return
    }
    try {
      const verification = await this.dependencies.probe.route(plan)
      if (verification.kind !== 'ready') {
        await this.degrade(preview, verification, {
          phase: preview.status === 'active' ? 'periodic_route_verification' : 'route_verification',
        })
      } else if (preview.status !== 'active') {
        this.publish(await this.dependencies.store.active(preview.id, verification.evidence))
      }
    } catch (error: unknown) {
      console.error(`[PreviewRouteController] Could not complete verification of preview '${preview.id}'.`, error)
    }
  }

  private async degrade(
    preview: PreviewRecord,
    failure: ProbeFailure,
    context: Record<string, unknown>,
  ): Promise<void> {
    this.publish(await this.dependencies.store.degraded(preview.id, undefined, { ...context, failure }))
  }

  private async recoverApplying(
    preview: PreviewRecord,
    observed: CaddyManagedRouteEntry | undefined,
  ): Promise<ApplyRecoveryResult | null> {
    if (preview.status !== 'applying') {
      return {
        preview,
        continueReconciliation: true,
      }
    }
    const decision = recoverApply(preview, this.observedDigest(observed))
    switch (decision.kind) {
      case 'pending_applied':
        return {
          preview: this.publish(await this.dependencies.store.applied(preview.id)),
          continueReconciliation: true,
        }
      case 'current_retained':
        return {
          preview: this.publish(
            await this.dependencies.store.rejectApply(
              preview.id,
              new IncusError(
                'Caddy preview replacement did not take effect and retained its known current route.',
                'CONFLICT',
              ),
              {
                phase: 'recover_applying_current_configuration',
              },
            ),
          ),
          continueReconciliation: false,
        }
      case 'absent':
        await this.requireCleanup(
          preview,
          new IncusError(
            'Applying preview has no observed Caddy route and cannot prove the pending mutation outcome.',
            'CONFLICT',
          ),
          {
            phase: 'recover_applying_absent_configuration',
          },
        )
        return null
      case 'unknown':
        await this.requireCleanup(
          preview,
          new IncusError(
            'Applying preview cannot prove whether Caddy contains its current or pending route.',
            'CONFLICT',
          ),
          {
            phase: 'recover_applying_unknown_configuration',
          },
        )
        return null
    }
  }

  private async recoverRemoving(preview: PreviewRecord, observed: CaddyManagedRouteEntry | undefined): Promise<void> {
    const decision = recoverRemoval(preview, this.observedDigest(observed))
    switch (decision.kind) {
      case 'absent':
        this.publish(await this.dependencies.store.inactive(preview.id))
        return
      case 'current_retained':
        this.publish(
          await this.dependencies.store.rejectRemoval(
            preview.id,
            new IncusError(
              'Caddy preview removal did not take effect and retained its known current route.',
              'CONFLICT',
            ),
            {
              phase: 'recover_removing_current_configuration',
            },
          ),
        )
        return
      case 'unknown':
        await this.requireCleanup(
          preview,
          new IncusError('Removing preview no longer matches its durable current Caddy configuration.', 'CONFLICT'),
          {
            phase: 'recover_removing_mismatched_configuration',
          },
        )
    }
  }

  private async handleApplyFailure(preview: PreviewRecord, error: unknown): Promise<void> {
    if (!this.confirmedRejection(error)) {
      await this.requireCleanup(preview, error, {
        phase: 'apply_caddy_route',
      })
      return
    }
    console.warn(`[PreviewRouteController] Caddy rejected the route for preview '${preview.id}'.`, error)
    this.publish(
      await this.dependencies.store.rejectApply(preview.id, error, {
        phase: 'apply_caddy_route_rejected',
      }),
    )
  }

  private async handleRemovalFailure(preview: PreviewRecord, error: unknown): Promise<void> {
    if (!this.confirmedRejection(error)) {
      await this.requireCleanup(preview, error, {
        phase: 'remove_caddy_route',
      })
      return
    }
    this.publish(
      await this.dependencies.store.rejectRemoval(preview.id, error, {
        phase: 'remove_caddy_route_rejected',
      }),
    )
  }

  private async requireCleanup(
    preview: PreviewRecord,
    error: unknown,
    context: Record<string, unknown>,
  ): Promise<void> {
    if (preview.status === 'cleanup_required') {
      return
    }
    const transition = await this.dependencies.store.cleanup(preview, error, {
      previewId: preview.id,
      capsuleId: preview.capsuleId,
      applicationName: preview.applicationName,
      ...context,
    })
    if (transition.changed) {
      this.publish(transition.preview)
    }
  }

  private publish(preview: PreviewRecord): PreviewRecord {
    this.dependencies.events.changed(preview)
    return preview
  }

  private findRoute(state: CaddyRoutesState, routeId: string): CaddyManagedRouteEntry | undefined {
    return state.routes.find(route => route.id === routeId)
  }

  private observedDigest(route: CaddyManagedRouteEntry | undefined): string | null {
    return route ? digestCapsuleRouteConfiguration(route.route) : null
  }

  private matchesPlan(route: CaddyManagedRouteEntry, plan: PreviewPlan): boolean {
    return this.observedDigest(route) === plan.configurationDigest
  }

  private matchesCurrent(route: CaddyManagedRouteEntry, preview: PreviewRecord): boolean {
    return (
      preview.currentConfigurationDigest !== null && this.observedDigest(route) === preview.currentConfigurationDigest
    )
  }

  private confirmedRejection(error: unknown): boolean {
    return error instanceof CaddyError && error.outcome !== CaddyMutationOutcome.UNKNOWN
  }

  private mutationNotAttempted(error: unknown): boolean {
    return error instanceof CaddyError && error.outcome === CaddyMutationOutcome.NOT_ATTEMPTED
  }
}
