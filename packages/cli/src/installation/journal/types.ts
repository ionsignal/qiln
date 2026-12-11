import { z } from 'zod'
import { authorizationSchemaOf } from '../../journal/history'
import { operationId, stepSchemaOf } from '../../journal/step'
import { commitSchema, hostSchema } from '../records'
import { INSTALLER_SPEC } from '../spec'

/**
 * Incus-side effects, and the one remote clone of the managed checkout. Pin and
 * credential writes are not journaled: each is an atomic record or file
 * transition, covered by the approval that shows it.
 */
export const INSTALL_ACTIONS = [
  'materialize-checkout',
  'delete-image',
  'import-image',
  'create-alias',
  'create-network',
  'create-acl',
  'create-volume',
  'create-instance',
  'update-instance',
] as const

export type InstallAction = (typeof INSTALL_ACTIONS)[number]

/**
 * The actions that are exactly one Incus request, as opposed to the remote
 * checkout script.
 */
export type IncusAction = Exclude<InstallAction, 'materialize-checkout'>

export function isIncusAction(action: InstallAction): action is IncusAction {
  return action !== 'materialize-checkout'
}

const sha256 = z.string().regex(/^[0-9a-f]{64}$/)
const text = z.string().min(1).max(256)

/**
 * The complete configuration change as the operator approved it. Each flag is a
 * decision made from one observation, so an empty plan shows that nothing is
 * left to apply. `checkout` clones the managed checkout of an AWS target at
 * `commit`, which is the recorded restore point, or origin's current main when
 * `pin` says that none is recorded yet. `image.import` uploads the staged
 * content without an alias, and `image.alias` points the managed alias at the
 * selected image. `image.replace` names the previous managed target and every
 * alias attached to it, which is the only destructive step. `acl` creates the
 * shared capsule ACL beside the network. `publish` says that the published port
 * devices of an existing instance differ from the expected ones, and the guarded
 * instance update reconciles them like the credentials. `ingress` is the
 * key-free digest of the generated ingress configuration, so a renewed
 * certificate or a changed endpoint is a different plan. It is null while no
 * certificate is available and in the first gate of an image replacement.
 */
export const planSchema = z.strictObject({
  kind: z.literal('configure'),
  fingerprint: sha256,
  checkout: z.strictObject({ commit: commitSchema, pin: z.boolean() }).nullable(),
  image: z.strictObject({
    replace: z.strictObject({ fingerprint: sha256, aliases: z.array(text).max(16) }).nullable(),
    import: z.boolean(),
    alias: z.boolean(),
  }),
  pin: z.boolean(),
  network: z.boolean(),
  acl: z.boolean(),
  volume: z.boolean(),
  instance: z.boolean(),
  publish: z.boolean(),
  credentials: z.enum(['generate', 'roster', 'reuse']),
  ingress: sha256.nullable(),
  deliver: z.boolean(),
})

export type ConfigurePlan = z.infer<typeof planSchema>

/**
 * Each authorization names the host that was assigned when it was approved, so
 * a host reassignment never rewrites earlier evidence.
 */
const authorizationSchema = authorizationSchemaOf(planSchema).extend({ host: hostSchema })
const stepSchema = stepSchemaOf(z.enum(INSTALL_ACTIONS))

/**
 * An asynchronous Incus operation reference. It is recorded before its wait
 * begins, so an interrupted wait remains visible as evidence.
 */
const operationSchema = z.strictObject({
  step: operationId,
  id: operationId,
  path: z.string().regex(/^\/1\.0\/operations\/[0-9a-f-]{36}$/),
})

/**
 * Accounting and recovery evidence for configuration, not a resumable
 * checkpoint. Every authorization names its host, which must be the installation's
 * current host or one of its earlier ones. Before the first release, changing
 * any literal or format rule resets local development state. After it, a
 * change needs a version bump and a versioned reader.
 */
export const evidenceSchema = z.strictObject({
  version: z.literal(INSTALLER_SPEC.evidenceVersion),
  authorizations: z.array(authorizationSchema).max(32),
  steps: z.array(stepSchema).max(64),
  operations: z.array(operationSchema).max(64),
})

export type ConfigureEvidence = z.infer<typeof evidenceSchema>
export type ConfigureAuthorization = ConfigureEvidence['authorizations'][number]
export type ConfigureStep = ConfigureEvidence['steps'][number]
export type ConfigureOperation = ConfigureEvidence['operations'][number]

/**
 * The steps one approved plan allows, in the order they run. A step whose
 * action is not listed here was never authorized. The checkout comes first, so
 * a clone failure never follows a long image upload. The import comes before the
 * destructive deletion, which waits until the new image has been checked, and
 * the alias is created last because deleting the old image removes its aliases.
 * The guarded instance update delivers the credentials and the published ports.
 */
export function actionsOf(plan: ConfigurePlan): readonly InstallAction[] {
  const actions: InstallAction[] = []
  if (plan.checkout !== null) {
    actions.push('materialize-checkout')
  }
  if (plan.image.import) {
    actions.push('import-image')
  }
  if (plan.image.replace !== null) {
    actions.push('delete-image')
  }
  if (plan.image.alias) {
    actions.push('create-alias')
  }
  if (plan.network) {
    actions.push('create-network')
  }
  if (plan.acl) {
    actions.push('create-acl')
  }
  if (plan.volume) {
    actions.push('create-volume')
  }
  if (plan.instance) {
    actions.push('create-instance')
  }
  if (plan.deliver || plan.publish) {
    actions.push('update-instance')
  }
  return actions
}

/**
 * A plan that changes nothing needs no approval and no terminal, so an
 * installation that already matches its evidence never prompts.
 */
export function isEmpty(plan: ConfigurePlan): boolean {
  return actionsOf(plan).length === 0 && !plan.pin && plan.credentials === 'reuse'
}
