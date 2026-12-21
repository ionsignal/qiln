import { z } from 'zod'
import {
  decodeMessageJson,
  isNatsTransportError,
  NatsConnectionManager,
  NatsTransportError,
  NatsTransportErrorCode,
  publishJson,
  requestJson,
  respondJson as respondNatsJson,
} from '../../transport'
import { detailsFromUnknown } from '../../utils/value'
import {
  SSH_AUTHORIZED_KEYS_SYNC_QUEUE,
  SSH_AUTHORIZED_KEYS_SYNC_SUBJECT,
  SSH_AUTHORIZED_KEYS_SYNC_TIMEOUT_MS,
  SshAuthorizedKeysSyncAckSchema,
  SshAuthorizedKeysSyncRequestSchema,
  type SshAuthorizedKeysSyncAck,
  type SshAuthorizedKeysSyncHandler,
  type SshAuthorizedKeysSyncRequestInput,
} from '../ssh'
import {
  CapsuleEventSchema,
  getCapsuleCommandDefinition,
  getCapsuleEventDefinition,
  type CapsuleCommandDefinitionFor,
  type CapsuleCommandName,
  type CapsuleEventDefinitionFor,
  type CapsuleEventName,
} from './messages'
import {
  CapsuleChannelError,
  CapsuleChannelErrorCode,
  toCapsuleCommandFailure,
  type CapsuleChannel,
  type CapsuleCommandHandler,
  type CapsuleCommandHandlerOptions,
  type CapsuleCommandInput,
  type CapsuleCommandOutput,
  type CapsuleCommandParsedInput,
  type CapsuleConnectionListener,
  type CapsuleEventEnvelope,
  type CapsuleEventFilter,
  type CapsuleEventInput,
  type CapsuleEventOutput,
} from './channel'
import {
  CapsuleRpcEnvelopeSchema,
  createCapsuleRpcFailureEnvelope,
  createCapsuleRpcSuccessEnvelope,
  type CapsuleRpcEnvelope,
  type CapsuleRpcFailureEnvelope,
} from './envelopes'
import {
  buildCapsuleCommandHandlerSubject,
  buildCapsuleCommandSubject,
  buildCapsuleEventSubject,
  buildCapsuleEventSubscriptionSubject,
  parseCapsuleSubject,
  CapsuleSubjectKind,
} from './subjects'
import { TargetSchema, isTargetEqual, type Target, type TargetTypeValue } from './targets'
import type { Msg, Subscription } from '@nats-io/transport-node'

const DEFAULT_COMMAND_QUEUE = 'qiln-capsule-workers'
const DEFAULT_LOGGER_PREFIX = '[CapsuleNatsChannel]'

export interface CapsuleNatsChannelConfig {
  servers: string | string[]
  token?: string
}

export interface CapsuleNatsChannelOptions {
  loggerPrefix?: string
  commandQueue?: string
  onResponderFailure?: (error: Error) => void
}

interface CapsuleTargetedDefinition {
  name: string
  target: {
    type: TargetTypeValue
    resolve(payload: unknown): Target
  }
}

interface ZodErrorLike {
  issues: readonly z.core.$ZodIssue[]
}
interface Responder {
  subscription: Subscription
  loop: Promise<void>
  draining: boolean
}

type ResponderGroup = 'commands' | 'sshAuthorizedKeysSync'

type ParseResult<TData> =
  | {
      ok: true
      data: TData
    }
  | {
      ok: false
      details: Record<string, unknown>
    }

function issuePathToJson(path: readonly PropertyKey[]): Array<string | number> {
  return path.map(segment => {
    if (typeof segment === 'symbol') {
      return segment.toString()
    }
    return segment
  })
}

function validationDetails(error: ZodErrorLike): Record<string, unknown> {
  return {
    validation: {
      issues: error.issues.map(issue => ({
        code: issue.code,
        path: issuePathToJson(issue.path),
        message: issue.message,
      })),
    },
  }
}

/**
 * Server-side NATS implementation of the capsule operation channel.
 *
 * Product code should not construct subjects or transport envelopes directly.
 *
 * This class owns the capsule subject family, request/reply envelope,
 * validation, and target checks for capsule commands and events. Raw NATS
 * plumbing lives in `transport` so future protocol adapters can reuse
 * connection mechanics without inheriting capsule semantics.
 */
export class CapsuleNatsChannel implements CapsuleChannel {
  private readonly connection: NatsConnectionManager
  private readonly commandQueue: string
  private readonly loggerPrefix: string
  private readonly onResponderFailure?: (error: Error) => void
  private readonly responders: Record<ResponderGroup, Responder[]> = {
    commands: [],
    sshAuthorizedKeysSync: [],
  }

  /*
   * TODO: Capsule targets validate routing and payload/subject consistency, but they do not authenticate
   * the command publisher. Qiln currently treats NATS as a private, trusted control plane, and all NATS
   * publishers are equivalently privileged to assert owner targets and operation actor provenance.
   *
   * After MVP, we will enforce producer identity and subject-level publish permissions, then bind Worker
   * authorization to that authenticated producer identity rather than trusting `input.target` and
   * `input.actor` assertions alone.
   */
  constructor(config: CapsuleNatsChannelConfig, options: CapsuleNatsChannelOptions = {}) {
    this.loggerPrefix = options.loggerPrefix ?? DEFAULT_LOGGER_PREFIX
    this.commandQueue = options.commandQueue ?? DEFAULT_COMMAND_QUEUE
    this.onResponderFailure = options.onResponderFailure
    this.connection = new NatsConnectionManager(config, {
      loggerPrefix: this.loggerPrefix,
    })
  }

  async start(): Promise<void> {
    await this.connection.start()
  }

  async flush(): Promise<void> {
    await this.connection.requireConnection().flush()
  }

  async shutdown(): Promise<void> {
    await this.connection.shutdown()
  }

  async stopCommands(): Promise<void> {
    await this.stopResponders('commands')
  }

  async stopSshAuthorizedKeysSync(): Promise<void> {
    await this.stopResponders('sshAuthorizedKeysSync')
  }

  onConnection(listener: CapsuleConnectionListener): () => void {
    return this.connection.onConnection(listener)
  }

  handle<TName extends CapsuleCommandName>(
    name: TName,
    handler: CapsuleCommandHandler<TName>,
    options: CapsuleCommandHandlerOptions = {},
  ): void {
    const definition = getCapsuleCommandDefinition(name)
    const subject = buildCapsuleCommandHandlerSubject(definition.target.type, name)
    const queue = options.queue ?? this.commandQueue
    const sub = queue ? this.connection.subscribe(subject, { queue }) : this.connection.subscribe(subject)
    this.respond('commands', sub, `command '${name}'`, msg => this.processCommandMessage(msg, name, handler, options))
  }

  async command<TName extends CapsuleCommandName>(
    name: TName,
    inputValue: CapsuleCommandInput<TName>,
  ): Promise<CapsuleCommandOutput<TName>> {
    const definition = getCapsuleCommandDefinition(name)
    const parsedInput = this.safeParseCommandInput(definition, inputValue)
    if (!parsedInput.ok) {
      throw new CapsuleChannelError(`Invalid input for capsule command '${name}'.`, {
        code: CapsuleChannelErrorCode.BAD_REQUEST,
        details: parsedInput.details,
      })
    }
    const resolvedTarget = this.safeResolveDefinitionTarget(definition, parsedInput.data)
    if (!resolvedTarget.ok) {
      throw new CapsuleChannelError(`Invalid target for capsule command '${name}'.`, {
        code: CapsuleChannelErrorCode.BAD_REQUEST,
        details: resolvedTarget.details,
      })
    }
    const subject = buildCapsuleCommandSubject(resolvedTarget.data, name)
    const data = await this.request(subject, parsedInput.data, definition.timeoutMs, `capsule command '${name}'`)
    const parsedOutput = this.safeParseCommandOutput(definition, data)
    if (!parsedOutput.ok) {
      throw new CapsuleChannelError(`Invalid output for capsule command '${name}'.`, {
        code: CapsuleChannelErrorCode.INTERNAL_ERROR,
        details: parsedOutput.details,
      })
    }
    return parsedOutput.data
  }

  /**
   * Sends one private SSH-to-Worker capsule authorized-key synchronization
   * request.
   *
   * This method intentionally exists only on the server-side concrete channel.
   * It is not part of CapsuleChannel or the public capsule command registry.
   */
  async syncSshAuthorizedKeys(inputValue: SshAuthorizedKeysSyncRequestInput): Promise<SshAuthorizedKeysSyncAck> {
    const parsedInput = SshAuthorizedKeysSyncRequestSchema.safeParse(inputValue)
    if (!parsedInput.success) {
      throw new CapsuleChannelError('Invalid SSH authorized-key synchronization request.', {
        code: CapsuleChannelErrorCode.BAD_REQUEST,
        details: validationDetails(parsedInput.error),
      })
    }
    const data = await this.request(
      SSH_AUTHORIZED_KEYS_SYNC_SUBJECT,
      parsedInput.data,
      SSH_AUTHORIZED_KEYS_SYNC_TIMEOUT_MS,
      'SSH authorized-key synchronization',
    )
    const acknowledgement = SshAuthorizedKeysSyncAckSchema.safeParse(data)
    if (!acknowledgement.success) {
      throw new CapsuleChannelError('Invalid SSH authorized-key synchronization acknowledgement.', {
        code: CapsuleChannelErrorCode.INTERNAL_ERROR,
        details: validationDetails(acknowledgement.error),
      })
    }
    return acknowledgement.data
  }

  private async request(subject: string, payload: unknown, timeoutMs: number, context: string): Promise<unknown> {
    let raw: unknown
    try {
      raw = await requestJson(this.connection, subject, payload, { timeoutMs, context, responseEmptyFallback: {} })
    } catch (error: unknown) {
      throw this.toCapsuleCommandTransportError(context, error)
    }
    const envelope = CapsuleRpcEnvelopeSchema.safeParse(raw)
    if (!envelope.success) {
      throw new CapsuleChannelError(`Malformed ${context} response envelope.`, {
        code: CapsuleChannelErrorCode.INTERNAL_ERROR,
        details: validationDetails(envelope.error),
      })
    }
    if (!envelope.data.success) {
      throw new CapsuleChannelError(envelope.data.message, {
        code: envelope.data.code,
        details: envelope.data.details,
      })
    }
    return envelope.data.data
  }

  /**
   * Registers the one narrowly scoped private Worker responder used to
   * synchronize capsule authorized keys.
   */
  handleSshAuthorizedKeysSync(
    handler: SshAuthorizedKeysSyncHandler,
    options: Pick<CapsuleCommandHandlerOptions, 'mapError'> = {},
  ): void {
    const sub = this.connection.subscribe(SSH_AUTHORIZED_KEYS_SYNC_SUBJECT, {
      queue: SSH_AUTHORIZED_KEYS_SYNC_QUEUE,
    })
    this.respond('sshAuthorizedKeysSync', sub, 'SSH authorized-key synchronization', msg =>
      this.processSshAuthorizedKeysSyncMessage(msg, handler, options),
    )
  }

  async publish<TName extends CapsuleEventName>(name: TName, eventValue: CapsuleEventInput<TName>): Promise<void> {
    const definition = getCapsuleEventDefinition(name)
    const parsedEvent = this.safeParseEventInput(definition, eventValue)
    if (!parsedEvent.ok) {
      throw new CapsuleChannelError(`Invalid payload for capsule event '${name}'.`, {
        code: CapsuleChannelErrorCode.BAD_REQUEST,
        details: parsedEvent.details,
      })
    }
    if (parsedEvent.data.type !== name) {
      throw new CapsuleChannelError(`Capsule event payload type does not match event '${name}'.`, {
        code: CapsuleChannelErrorCode.BAD_REQUEST,
        details: {
          payloadType: parsedEvent.data.type,
          expectedType: name,
        },
      })
    }
    const resolvedTarget = this.safeResolveDefinitionTarget(definition, parsedEvent.data)
    if (!resolvedTarget.ok) {
      throw new CapsuleChannelError(`Invalid target for capsule event '${name}'.`, {
        code: CapsuleChannelErrorCode.BAD_REQUEST,
        details: resolvedTarget.details,
      })
    }
    const subject = buildCapsuleEventSubject(resolvedTarget.data, name)
    try {
      publishJson(this.connection, subject, parsedEvent.data, {
        context: `capsule event '${name}'`,
      })
    } catch (error: unknown) {
      throw this.toCapsulePublishTransportError(name, error)
    }
  }

  /**
   * Aborting `signal` unsubscribes, which also ends an iterator waiting for its
   * next message. The shared connection stays open.
   */
  async *subscribe(
    filter: CapsuleEventFilter = () => true,
    signal?: AbortSignal,
  ): AsyncIterable<CapsuleEventEnvelope> {
    const sub = this.connection.subscribe(buildCapsuleEventSubscriptionSubject())
    const shutdownSignal = this.connection.signal
    const cancel = () => this.connection.unsubscribeSafely(sub)
    signal?.addEventListener('abort', cancel)
    if (signal?.aborted) {
      cancel()
    }
    try {
      for await (const msg of sub) {
        if (shutdownSignal.aborted || signal?.aborted) {
          break
        }
        const envelope = this.decodeEventMessage(msg)
        if (!envelope) {
          continue
        }
        let accepted = false
        try {
          accepted = filter(envelope.event, envelope)
        } catch (error: unknown) {
          console.warn(`${this.loggerPrefix} Event filter rejected with an error. Dropping event.`, error)
          continue
        }
        if (accepted) {
          yield envelope
        }
      }
    } catch (error: unknown) {
      if (!(error instanceof Error && error.name === 'AbortError') && !shutdownSignal.aborted && !signal?.aborted) {
        throw error
      }
    } finally {
      signal?.removeEventListener('abort', cancel)
      this.connection.untrack(sub)
      this.connection.unsubscribeSafely(sub)
    }
  }

  /**
   * A subscription can close while its handler is awaiting another service.
   * Monitor closure independently of the iterator, but report a loss only once.
   */
  private respond(
    group: ResponderGroup,
    sub: Subscription,
    label: string,
    reply: (msg: Msg) => Promise<CapsuleRpcEnvelope>,
  ): void {
    const signal = this.connection.signal
    const responder: Responder = { subscription: sub, draining: false, loop: Promise.resolve() }
    this.responders[group].push(responder)
    let reported = false
    const lost = () => {
      if (reported || signal.aborted || responder.draining) {
        return
      }
      reported = true
      const error = new Error(`NATS responder terminated unexpectedly for ${label}.`)
      console.error(`${this.loggerPrefix} ${error.message}`)
      this.onResponderFailure?.(error)
    }
    void sub.closed.then(lost, lost)
    responder.loop = (async () => {
      try {
        for await (const msg of sub) {
          if (signal.aborted) {
            break
          }
          if (!msg.reply) {
            continue
          }
          let response: CapsuleRpcEnvelope
          try {
            response = await reply(msg)
          } catch {
            // Do not log a malformed payload, invoke the handler again, or
            // claim that a mutation had no effect.
            console.error(`${this.loggerPrefix} Unexpected request processing failure for ${label}.`)
            response = this.failureEnvelope(CapsuleChannelErrorCode.INTERNAL_ERROR, 'Request processing failed.')
          }
          this.respondJson(msg, response)
        }
      } catch (error: unknown) {
        if (responder.draining && !signal.aborted) {
          throw new Error(`NATS responder failed while draining ${label}.`, { cause: error })
        }
      } finally {
        this.connection.untrack(sub)
        this.connection.unsubscribeSafely(sub)
        lost()
      }
    })()
  }

  /**
   * Stop only the selected subscriptions. In particular, a command handler
   * may still issue requests and receive replies on this connection.
   */
  private async stopResponders(group: ResponderGroup): Promise<void> {
    const responders = this.responders[group]
    for (const responder of responders) {
      responder.draining = true
    }
    await Promise.all(
      responders.map(async ({ subscription, loop }) => {
        await Promise.all([subscription.drain(), loop])
      }),
    )
    responders.length = 0
  }

  private async processSshAuthorizedKeysSyncMessage(
    msg: Msg,
    handler: SshAuthorizedKeysSyncHandler,
    options: Pick<CapsuleCommandHandlerOptions, 'mapError'>,
  ): Promise<CapsuleRpcEnvelope> {
    if (msg.subject !== SSH_AUTHORIZED_KEYS_SYNC_SUBJECT) {
      return this.failureEnvelope(
        CapsuleChannelErrorCode.BAD_REQUEST,
        'Malformed SSH authorized-key synchronization subject.',
      )
    }
    const decoded = decodeMessageJson(msg, {
      context: 'SSH authorized-key synchronization request',
      emptyFallback: {},
    })
    if (!decoded.ok) {
      return this.failureEnvelope(
        CapsuleChannelErrorCode.BAD_REQUEST,
        'Malformed SSH authorized-key synchronization JSON payload.',
      )
    }
    const parsedInput = SshAuthorizedKeysSyncRequestSchema.safeParse(decoded.data)
    if (!parsedInput.success) {
      return this.failureEnvelope(
        CapsuleChannelErrorCode.BAD_REQUEST,
        'Invalid SSH authorized-key synchronization payload.',
      )
    }
    try {
      const result = await handler(parsedInput.data)
      const acknowledgement = SshAuthorizedKeysSyncAckSchema.safeParse(result)
      if (!acknowledgement.success) {
        console.error(`${this.loggerPrefix} SSH authorized-key synchronization returned an invalid acknowledgement.`)
        return this.failureEnvelope(
          CapsuleChannelErrorCode.INTERNAL_ERROR,
          'Invalid SSH authorized-key synchronization acknowledgement.',
        )
      }
      return createCapsuleRpcSuccessEnvelope(acknowledgement.data)
    } catch (error: unknown) {
      return this.mapCommandError(error, options)
    }
  }

  private async processCommandMessage<TName extends CapsuleCommandName>(
    msg: Msg,
    name: TName,
    handler: CapsuleCommandHandler<TName>,
    options: CapsuleCommandHandlerOptions,
  ): Promise<CapsuleRpcEnvelope> {
    const parsedSubject = parseCapsuleSubject(msg.subject)
    if (!parsedSubject || parsedSubject.kind !== CapsuleSubjectKind.COMMAND || parsedSubject.operation !== name) {
      return this.failureEnvelope(
        CapsuleChannelErrorCode.BAD_REQUEST,
        `Malformed capsule command subject for '${name}'.`,
        {
          subject: msg.subject,
        },
      )
    }
    const definition = getCapsuleCommandDefinition(name)
    const decoded = decodeMessageJson(msg, {
      context: `capsule command '${name}' request`,
      emptyFallback: {},
    })
    if (!decoded.ok) {
      return this.failureEnvelope(
        CapsuleChannelErrorCode.BAD_REQUEST,
        `Malformed JSON payload for capsule command '${name}'.`,
        {
          parseError: this.transportErrorDetails(decoded.error),
        },
      )
    }
    const parsedInput = this.safeParseCommandInput(definition, decoded.data)
    if (!parsedInput.ok) {
      return this.failureEnvelope(
        CapsuleChannelErrorCode.BAD_REQUEST,
        `Invalid payload for capsule command '${name}'.`,
        parsedInput.details,
      )
    }
    const expectedTarget = this.safeResolveDefinitionTarget(definition, parsedInput.data)
    if (!expectedTarget.ok) {
      return this.failureEnvelope(
        CapsuleChannelErrorCode.BAD_REQUEST,
        `Failed to resolve capsule command target for '${name}'.`,
        expectedTarget.details,
      )
    }
    if (!isTargetEqual(parsedSubject.target, expectedTarget.data)) {
      return this.failureEnvelope(
        CapsuleChannelErrorCode.FORBIDDEN,
        `Capsule command '${name}' target does not match payload target.`,
        {
          subjectTarget: parsedSubject.target,
          expectedTarget: expectedTarget.data,
        },
      )
    }
    try {
      const result = await handler(parsedInput.data, {
        target: expectedTarget.data,
        name,
      })
      const parsedOutput = this.safeParseCommandOutput(definition, result)
      if (!parsedOutput.ok) {
        console.error(
          `${this.loggerPrefix} Output validation failed for capsule command '${name}'.`,
          parsedOutput.details,
        )
        return this.failureEnvelope(
          CapsuleChannelErrorCode.INTERNAL_ERROR,
          `Invalid output for capsule command '${name}'.`,
        )
      }
      return createCapsuleRpcSuccessEnvelope(parsedOutput.data)
    } catch (error: unknown) {
      return this.mapCommandError(error, options)
    }
  }

  private mapCommandError(error: unknown, options: CapsuleCommandHandlerOptions): CapsuleRpcFailureEnvelope {
    try {
      const failure = options.mapError
        ? options.mapError(error)
        : toCapsuleCommandFailure(error, 'Internal capsule command handler error.')
      return createCapsuleRpcFailureEnvelope(failure)
    } catch {
      return this.failureEnvelope(CapsuleChannelErrorCode.INTERNAL_ERROR, 'Capsule command error mapper failed.')
    }
  }

  private decodeEventMessage(msg: Msg): CapsuleEventEnvelope | null {
    const parsedSubject = parseCapsuleSubject(msg.subject)
    if (!parsedSubject || parsedSubject.kind !== CapsuleSubjectKind.EVENT) {
      console.warn(`${this.loggerPrefix} Dropping event with malformed capsule subject '${msg.subject}'.`)
      return null
    }
    const definition = getCapsuleEventDefinition(parsedSubject.operation)
    if (!definition) {
      console.warn(`${this.loggerPrefix} Dropping event with unknown capsule event name '${parsedSubject.operation}'.`)
      return null
    }
    const decoded = decodeMessageJson(msg, {
      context: `capsule event '${definition.name}'`,
      emptyFallback: {},
    })
    if (!decoded.ok) {
      console.warn(`${this.loggerPrefix} Dropping capsule event '${definition.name}' with malformed JSON payload.`, {
        parseError: this.transportErrorDetails(decoded.error),
      })
      return null
    }
    const parsedEvent = CapsuleEventSchema.safeParse(decoded.data)
    if (!parsedEvent.success) {
      console.warn(
        `${this.loggerPrefix} Dropping malformed capsule event '${definition.name}'.`,
        validationDetails(parsedEvent.error),
      )
      return null
    }
    if (parsedEvent.data.type !== definition.name) {
      console.warn(`${this.loggerPrefix} Dropping capsule event whose payload type does not match subject operation.`, {
        payloadType: parsedEvent.data.type,
        subjectOperation: definition.name,
      })
      return null
    }
    const expectedTarget = this.safeResolveDefinitionTarget(definition, parsedEvent.data)
    if (!expectedTarget.ok) {
      console.warn(
        `${this.loggerPrefix} Dropping capsule event '${definition.name}' because target resolution failed.`,
        expectedTarget.details,
      )
      return null
    }
    if (!isTargetEqual(parsedSubject.target, expectedTarget.data)) {
      console.warn(
        `${this.loggerPrefix} Dropping capsule event '${definition.name}' whose subject target does not match payload target.`,
        {
          subjectTarget: parsedSubject.target,
          expectedTarget: expectedTarget.data,
        },
      )
      return null
    }
    return {
      target: expectedTarget.data,
      event: parsedEvent.data,
    }
  }

  private safeResolveDefinitionTarget(definition: CapsuleTargetedDefinition, payload: unknown): ParseResult<Target> {
    let rawTarget: Target
    try {
      rawTarget = definition.target.resolve(payload)
    } catch (error: unknown) {
      return {
        ok: false,
        details: {
          target: {
            message: `Failed to resolve target for capsule operation '${definition.name}'.`,
            error: detailsFromUnknown(error),
          },
        },
      }
    }
    const parsedTarget = TargetSchema.safeParse(rawTarget)
    if (!parsedTarget.success) {
      return {
        ok: false,
        details: validationDetails(parsedTarget.error),
      }
    }
    if (parsedTarget.data.type !== definition.target.type) {
      return {
        ok: false,
        details: {
          target: {
            expectedType: definition.target.type,
            actualType: parsedTarget.data.type,
            value: parsedTarget.data,
          },
        },
      }
    }
    return {
      ok: true,
      data: parsedTarget.data,
    }
  }

  private safeParseCommandInput<TName extends CapsuleCommandName>(
    definition: CapsuleCommandDefinitionFor<TName>,
    value: unknown,
  ): ParseResult<CapsuleCommandParsedInput<TName>> {
    const parsed = definition.inputSchema.safeParse(value)
    if (!parsed.success) {
      return {
        ok: false,
        details: validationDetails(parsed.error),
      }
    }
    return {
      ok: true,
      data: parsed.data as unknown as CapsuleCommandParsedInput<TName>,
    }
  }

  private safeParseCommandOutput<TName extends CapsuleCommandName>(
    definition: CapsuleCommandDefinitionFor<TName>,
    value: unknown,
  ): ParseResult<CapsuleCommandOutput<TName>> {
    const parsed = definition.outputSchema.safeParse(value)
    if (!parsed.success) {
      return {
        ok: false,
        details: validationDetails(parsed.error),
      }
    }
    return {
      ok: true,
      data: parsed.data as unknown as CapsuleCommandOutput<TName>,
    }
  }

  private safeParseEventInput<TName extends CapsuleEventName>(
    definition: CapsuleEventDefinitionFor<TName>,
    value: unknown,
  ): ParseResult<CapsuleEventOutput<TName>> {
    const parsed = definition.schema.safeParse(value)
    if (!parsed.success) {
      return {
        ok: false,
        details: validationDetails(parsed.error),
      }
    }
    return {
      ok: true,
      data: parsed.data as unknown as CapsuleEventOutput<TName>,
    }
  }

  private failureEnvelope(
    code: CapsuleChannelErrorCode,
    message: string,
    details?: unknown,
  ): CapsuleRpcFailureEnvelope {
    return createCapsuleRpcFailureEnvelope(details === undefined ? { code, message } : { code, message, details })
  }

  private respondJson(msg: Msg, payload: unknown): void {
    try {
      const sent = respondNatsJson(msg, payload, {
        context: `capsule RPC response on subject '${msg.subject}'`,
        fallbackPayload: this.failureEnvelope(
          CapsuleChannelErrorCode.INTERNAL_ERROR,
          'Capsule command returned a non-serializable response.',
        ),
      })
      if (!sent) {
        console.warn(`${this.loggerPrefix} Capsule RPC reply was not sent.`)
      }
    } catch {
      console.error(`${this.loggerPrefix} Failed to serialize or send a capsule RPC response.`)
    }
  }

  private toCapsuleCommandTransportError(context: string, error: unknown): CapsuleChannelError {
    if (!isNatsTransportError(error)) {
      return new CapsuleChannelError(`Failed to send ${context}.`, {
        code: CapsuleChannelErrorCode.TRANSPORT_ERROR,
        details: detailsFromUnknown(error),
      })
    }
    const details = this.transportErrorDetails(error)
    if (error.code === NatsTransportErrorCode.TIMEOUT) {
      return new CapsuleChannelError(`${context} timed out.`, {
        code: CapsuleChannelErrorCode.TIMEOUT,
        details,
      })
    }
    if (error.code === NatsTransportErrorCode.SERIALIZATION_ERROR) {
      return new CapsuleChannelError(`Failed to serialize ${context} request.`, {
        code: CapsuleChannelErrorCode.BAD_REQUEST,
        details,
      })
    }
    if (error.code === NatsTransportErrorCode.PARSE_ERROR) {
      return new CapsuleChannelError(`Failed to parse ${context} response JSON.`, {
        code: CapsuleChannelErrorCode.INTERNAL_ERROR,
        details,
      })
    }
    if (error.code === NatsTransportErrorCode.NOT_STARTED) {
      return new CapsuleChannelError(error.message, {
        code: CapsuleChannelErrorCode.TRANSPORT_ERROR,
        details,
      })
    }
    return new CapsuleChannelError(`Failed to send ${context}.`, {
      code: CapsuleChannelErrorCode.TRANSPORT_ERROR,
      details,
    })
  }

  private toCapsulePublishTransportError(eventName: string, error: unknown): CapsuleChannelError {
    if (!isNatsTransportError(error)) {
      return new CapsuleChannelError(`Failed to publish capsule event '${eventName}'.`, {
        code: CapsuleChannelErrorCode.TRANSPORT_ERROR,
        details: detailsFromUnknown(error),
      })
    }
    const details = this.transportErrorDetails(error)
    if (error.code === NatsTransportErrorCode.SERIALIZATION_ERROR) {
      return new CapsuleChannelError(`Failed to serialize capsule event '${eventName}'.`, {
        code: CapsuleChannelErrorCode.BAD_REQUEST,
        details,
      })
    }
    if (error.code === NatsTransportErrorCode.NOT_STARTED) {
      return new CapsuleChannelError(error.message, {
        code: CapsuleChannelErrorCode.TRANSPORT_ERROR,
        details,
      })
    }
    return new CapsuleChannelError(`Failed to publish capsule event '${eventName}'.`, {
      code: CapsuleChannelErrorCode.TRANSPORT_ERROR,
      details,
    })
  }

  private transportErrorDetails(error: NatsTransportError): Record<string, unknown> | undefined {
    if (error.details !== undefined) {
      return (
        detailsFromUnknown(error.details) ?? {
          name: error.name,
          message: error.message,
          code: error.code,
        }
      )
    }
    return {
      name: error.name,
      message: error.message,
      code: error.code,
    }
  }
}
