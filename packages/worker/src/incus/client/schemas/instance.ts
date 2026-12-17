import { z } from 'zod'
import { CapsuleRootfsImageFingerprintSchema, CapsuleRootfsImageProjectSchema } from '@qiln/core/server'

const MAX_GUEST_ID = 4_294_967_295
const ENVIRONMENT_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

function isNulFree(value: string): boolean {
  return !value.includes('\0')
}

function isCanonicalGuestPath(value: string): boolean {
  return (
    value === '/' ||
    (value.startsWith('/') &&
      isNulFree(value) &&
      value
        .slice(1)
        .split('/')
        .every(segment => segment !== '' && segment !== '.' && segment !== '..'))
  )
}

export const IncusDeviceSchema = z
  .object({
    type: z.string(),
  })
  .catchall(z.string())

export const IncusDeviceMapSchema = z.record(z.string(), IncusDeviceSchema)

export const IncusInstanceImageAliasSourceSchema = z
  .object({
    type: z.literal('image'),
    alias: z.string(),
  })
  .strict()

/**
 * Exact rootfs source used when reconstructing a branch from durable capsule
 * history. Fingerprint and source project are both required so Incus cannot
 * resolve a mutable alias during reconstruction.
 */
export const IncusInstanceImageFingerprintSourceSchema = z
  .object({
    type: z.literal('image'),
    fingerprint: CapsuleRootfsImageFingerprintSchema,
    project: CapsuleRootfsImageProjectSchema,
  })
  .strict()

export const IncusInstanceSourceSchema = z.union([
  IncusInstanceImageAliasSourceSchema,
  IncusInstanceImageFingerprintSourceSchema,
])

export const IncusInstanceCreatePayloadSchema = z
  .object({
    name: z.string(),
    source: IncusInstanceSourceSchema,
    config: z.record(z.string(), z.string()).optional(),
    devices: IncusDeviceMapSchema.optional(),
  })
  .strict()

export const IncusInstanceFullSchema = z
  .object({
    architecture: z.string().optional(),
    config: z.record(z.string(), z.string()).optional(),
    devices: IncusDeviceMapSchema.optional(),
    ephemeral: z.boolean().optional(),
    profiles: z.array(z.string()).optional(),
    restore: z.string().optional(),
    stateful: z.boolean().optional(),
    description: z.string().optional(),
    name: z.string(),
    status: z.string(),
    status_code: z.number(),
  })
  .loose()

const ExecArgumentSchema = z.string().refine(isNulFree, 'Command arguments cannot contain NUL characters.')
const GuestIdSchema = z.int().min(1, 'Guest commands must run as an explicit non-root identity.').max(MAX_GUEST_ID)

/**
 * Non-interactive guest command execution request.
 *
 * Incus runs the argument vector directly, without shell interpretation, and
 * records only the exit status. Instance-configured environment variables are
 * merged beneath `environment`, so the result is not an isolated environment.
 */
export const IncusExecPayloadSchema = z
  .object({
    command: z.tuple([ExecArgumentSchema.min(1)], ExecArgumentSchema),
    user: GuestIdSchema,
    group: GuestIdSchema,
    cwd: z.string().refine(isCanonicalGuestPath, 'Working directory must be a canonical absolute guest path.'),
    environment: z.record(
      z.string().regex(ENVIRONMENT_NAME_PATTERN, 'Environment variable names must be portable identifiers.'),
      z.string().refine(isNulFree, 'Environment values cannot contain NUL characters.'),
    ),
    'wait-for-websocket': z.literal(false),
    interactive: z.literal(false),
    'record-output': z.literal(false),
  })
  .strict()

/**
 * Exit status Incus records in the metadata of a completed execution.
 */
export const IncusExecMetadataSchema = z
  .object({
    return: z.int().min(0).max(255),
  })
  .loose()

export interface IncusExecOptions {
  command: readonly string[]
  user: number
  group: number
  cwd: string
  environment: Readonly<Record<string, string>>
  timeoutMs: number
}

export interface IncusExecResult {
  operationId: string
  exitCode: number
}

export type IncusDeviceMap = z.infer<typeof IncusDeviceMapSchema>
export type IncusInstanceImageAliasSource = z.infer<typeof IncusInstanceImageAliasSourceSchema>
export type IncusInstanceImageFingerprintSource = z.infer<typeof IncusInstanceImageFingerprintSourceSchema>
export type IncusInstanceSource = z.infer<typeof IncusInstanceSourceSchema>
export type IncusInstanceCreatePayload = z.infer<typeof IncusInstanceCreatePayloadSchema>
export type IncusInstanceFull = z.infer<typeof IncusInstanceFullSchema>
export type IncusExecPayload = z.infer<typeof IncusExecPayloadSchema>
