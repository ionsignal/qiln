import { randomInt } from 'node:crypto'
import { styleText } from 'node:util'
import { z } from 'zod'
import { InstallerError } from '../../diagnostic/error'
import { operationId } from '../../journal/step'
import { sendEvidence } from '../child/evidence'
import { accept } from '../primitives'
import { passwordReceiptSchema, type PasswordReceipt } from './types'

interface PasswordContext {
  accountId: string
  operatorName: string
}

export const passwordEvidenceSchema = z.strictObject({
  kind: z.literal('password-created'),
  operationId,
  mutationId: operationId,
  receipt: passwordReceiptSchema.extend({ delivered: z.literal(false) }),
})

const acknowledgmentSchema = z.strictObject({
  kind: z.literal('password-retained'),
  operationId,
  mutationId: operationId,
})

export type PasswordEvidence = z.infer<typeof passwordEvidenceSchema>
export type PasswordAcknowledgment = z.infer<typeof acknowledgmentSchema>

const CATEGORIES = ['ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz', '0123456789', '!@#$^&*_-+=']

export function generatePassword(minimum: number): string {
  const alphabet = CATEGORIES.join('')
  const characters = CATEGORIES.map(category => category[randomInt(category.length)])
  while (characters.length < Math.max(32, minimum)) {
    characters.push(alphabet[randomInt(alphabet.length)])
  }
  for (let index = characters.length - 1; index > 0; index--) {
    const other = randomInt(index + 1)
    ;[characters[index], characters[other]] = [characters[other], characters[index]]
  }
  return characters.join('')
}

export function requireTerminal(): void {
  if (!process.stdout.isTTY) {
    throw new InstallerError({
      code: 'INTERACTIVE_TERMINAL_REQUIRED',
      retry: 'qiln aws connect',
    })
  }
}

export async function reveal(password: string, context: PasswordContext): Promise<void> {
  requireTerminal()
  if (!/^[\x21-\x7e]{8,128}$/.test(password)) {
    throw new InstallerError({
      code: 'AWS_BOOTSTRAP_PASSWORD_UNAVAILABLE',
    })
  }
  const highlighted = styleText(['yellow', 'bold'], password, {
    stream: process.stdout,
  })
  try {
    await new Promise<void>((resolve, reject) => {
      process.stdout.write(
        `\nAction required: Copy the initial password when it appears. It is shown once and is not retained by Qiln.\n\nInitial operator password (shown once)\nAWS account: ${context.accountId}\nOperator: ${context.operatorName}\n\n${highlighted}\n\nCopy this password now and replace it in the AWS browser.\nQiln does not store this password and will not display it again.\n\n`,
        error => {
          if (error) {
            reject(error)
          } else {
            resolve()
          }
        },
      )
    })
  } catch {
    throw new InstallerError({
      code: 'AWS_BOOTSTRAP_PASSWORD_UNAVAILABLE',
    })
  }
}

function acknowledgmentFor(evidence: PasswordEvidence) {
  return acknowledgmentSchema.refine(
    acknowledgment =>
      acknowledgment.operationId === evidence.operationId && acknowledgment.mutationId === evidence.mutationId,
  )
}

/**
 * The password remains in this child. Only the creation receipt crosses IPC,
 * and terminal delivery starts after the parent confirms durable retention.
 */
export async function retainPassword(
  operation: string,
  mutation: string,
  receipt: PasswordReceipt,
  signal: AbortSignal,
): Promise<void> {
  const evidence = accept(passwordEvidenceSchema, {
    kind: 'password-created',
    operationId: operation,
    mutationId: mutation,
    receipt,
  })
  if (evidence === null) {
    throw new InstallerError({
      code: 'AWS_BOOTSTRAP_PASSWORD_UNAVAILABLE',
    })
  }
  const acknowledgment = acknowledgmentFor(evidence)
  await sendEvidence(
    evidence,
    message => acknowledgment.safeParse(message).success,
    signal,
    'AWS_BOOTSTRAP_PASSWORD_UNAVAILABLE',
  )
}
