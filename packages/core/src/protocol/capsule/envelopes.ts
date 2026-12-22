import { z } from 'zod'
import { CapsuleFailureCodeSchema, type CapsuleFailureCode } from '../../schemas/capsule/failure'
import { CapsuleChannelErrorCodeSchema } from './channel'
import type { CapsuleChannelErrorCode, CapsuleCommandFailure } from './channel'

export const CapsuleRpcSuccessEnvelopeSchema = z
  .object({
    success: z.literal(true),
    data: z.unknown(),
  })
  .strict()

export const CapsuleRpcFailureEnvelopeSchema = z
  .object({
    success: z.literal(false),
    code: CapsuleChannelErrorCodeSchema,
    message: z.string(),
    details: z.unknown().optional(),
    reason: CapsuleFailureCodeSchema.optional(),
  })
  .strict()

export const CapsuleRpcEnvelopeSchema = z.discriminatedUnion('success', [
  CapsuleRpcSuccessEnvelopeSchema,
  CapsuleRpcFailureEnvelopeSchema,
])

export type CapsuleRpcSuccessEnvelope<TData = unknown> = {
  success: true
  data: TData
}

export type CapsuleRpcFailureEnvelope = {
  success: false
  code: CapsuleChannelErrorCode
  message: string
  details?: unknown
  reason?: CapsuleFailureCode
}

export type CapsuleRpcEnvelope<TData = unknown> = CapsuleRpcSuccessEnvelope<TData> | CapsuleRpcFailureEnvelope

export function createCapsuleRpcSuccessEnvelope<TData>(data: TData): CapsuleRpcSuccessEnvelope<TData> {
  return {
    success: true,
    data,
  }
}

export function createCapsuleRpcFailureEnvelope({
  code,
  message,
  details,
  reason,
}: CapsuleCommandFailure): CapsuleRpcFailureEnvelope {
  return {
    success: false,
    code,
    message,
    ...(details === undefined ? {} : { details }),
    ...(reason === undefined ? {} : { reason }),
  }
}
