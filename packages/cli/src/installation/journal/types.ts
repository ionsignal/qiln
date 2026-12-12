import { z } from 'zod'
import { authorizationSchemaOf } from '../../journal/history'
import { operationId, stepSchemaOf } from '../../journal/step'
import { commitSchema, hostSchema } from '../records'
import { INSTALLER_SPEC } from '../spec'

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
export type IncusAction = Exclude<InstallAction, 'materialize-checkout'>

const sha256 = z.string().regex(/^[0-9a-f]{64}$/)
const text = z.string().min(1).max(256)

export function isIncusAction(action: InstallAction): action is IncusAction {
  return action !== 'materialize-checkout'
}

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

const authorizationSchema = authorizationSchemaOf(planSchema).extend({ host: hostSchema })
const stepSchema = stepSchemaOf(z.enum(INSTALL_ACTIONS))
const operationSchema = z.strictObject({
  step: operationId,
  id: operationId,
  path: z.string().regex(/^\/1\.0\/operations\/[0-9a-f-]{36}$/),
})

export const evidenceSchema = z.strictObject({
  version: z.literal(INSTALLER_SPEC.evidenceVersion),
  authorizations: z.array(authorizationSchema).max(32),
  steps: z.array(stepSchema).max(64),
  operations: z.array(operationSchema).max(64),
})

export type ConfigureEvidence = z.infer<typeof evidenceSchema>
export type ConfigureAuthorization = ConfigureEvidence['authorizations'][number]
export type ConfigureStep = ConfigureEvidence['steps'][number]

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

export function isEmpty(plan: ConfigurePlan): boolean {
  return actionsOf(plan).length === 0 && !plan.pin && plan.credentials === 'reuse'
}
