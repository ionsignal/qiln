import { Buffer } from 'node:buffer'
import { and, eq } from 'drizzle-orm'
import {
  digestSshAuthorizedKeysBytes,
  encodeSshAuthorizedKeys,
  parseSshAuthorizedKeysSyncRequest,
  type CapsulePersistence,
  type CapsuleTables,
  type SshAuthorizedKeysSyncAck,
  type SshAuthorizedKeysSyncRequest,
} from '@qiln/core/server'
import { IncusError } from '../errors'
import { capsuleInstanceName } from './capsule/resource/identity'
import type { IncusInstanceFileMetadata } from '../incus/client/files'
import type { IncusClient } from '../incus/client'
import type { ProjectService } from './project'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'

const SSH_AUTHORIZED_KEYS_DIRECTORY = '/etc/ssh/qiln'
const SSH_AUTHORIZED_KEYS_FILE = '/etc/ssh/qiln/authorized_keys'

interface CapsuleSshRuntimeIdentity {
  capsuleId: string
  ownerId: string
  instanceName: string
  namespace: string
}

/**
 * Worker-local, non-authoritative capsule authorized-key writer.
 *
 * Host grants, keys, fences, tickets, redemption, and relay state remain the
 * only authorization authority. This service only maintains the capsule-local
 * defense-in-depth file and stores no synchronization state.
 */
export class SshAuthorizedKeysSyncService<
  TDatabase extends PostgresJsDatabase = PostgresJsDatabase,
  TTables extends CapsuleTables = CapsuleTables,
> {
  private readonly capsuleWrites = new Map<string, Promise<void>>()

  constructor(
    private readonly persistence: CapsulePersistence<TDatabase, TTables>,
    private readonly incus: IncusClient,
    private readonly projects: ProjectService,
  ) {}

  /**
   * Serializes writes for one capsule within this Worker process.
   *
   * A failed predecessor does not prevent a later independently delivered
   * request from running. No retry, reconciliation, or durable ordering state
   * is introduced.
   */
  public async synchronize(requestValue: SshAuthorizedKeysSyncRequest): Promise<SshAuthorizedKeysSyncAck> {
    const request = parseSshAuthorizedKeysSyncRequest(requestValue)
    const predecessor = this.capsuleWrites.get(request.capsuleId) ?? Promise.resolve()
    const execution = predecessor
      .catch(() => undefined)
      .then(async () => {
        await this.synchronizeCapsule(request)
      })
    let trackedExecution: Promise<void>
    trackedExecution = execution.finally(() => {
      if (this.capsuleWrites.get(request.capsuleId) === trackedExecution) {
        this.capsuleWrites.delete(request.capsuleId)
      }
    })
    this.capsuleWrites.set(request.capsuleId, trackedExecution)
    await trackedExecution
    return {
      ok: true,
    }
  }

  private async synchronizeCapsule(request: SshAuthorizedKeysSyncRequest): Promise<void> {
    const capsule = await this.resolveRuntimeIdentity(request)
    const encoded = encodeSshAuthorizedKeys(request.keyLines)
    if (encoded.digest !== request.digest) {
      throw new IncusError('SSH authorized-key synchronization digest failed Worker verification.', 'CONFLICT', {
        ownerId: request.ownerId,
        capsuleId: request.capsuleId,
      })
    }
    const project = this.incus.project(capsule.namespace)
    await this.preflightStaticSubstrate(project.files, capsule)
    await project.files.write(capsule.instanceName, SSH_AUTHORIZED_KEYS_FILE, encoded.bytes, {
      uid: 0,
      gid: 1000,
      mode: '0640',
      type: 'file',
      write: 'overwrite',
    })
    const readback = await project.files.read(capsule.instanceName, SSH_AUTHORIZED_KEYS_FILE)
    this.assertMetadata(readback.metadata, capsule, SSH_AUTHORIZED_KEYS_FILE, 'file', '0640')
    if (!Buffer.from(readback.data).equals(Buffer.from(encoded.bytes))) {
      throw new IncusError('Capsule SSH authorized-key readback did not match the requested bytes.', 'CONFLICT', {
        ownerId: capsule.ownerId,
        capsuleId: capsule.capsuleId,
      })
    }
    if (digestSshAuthorizedKeysBytes(readback.data) !== request.digest) {
      throw new IncusError('Capsule SSH authorized-key readback digest verification failed.', 'CONFLICT', {
        ownerId: capsule.ownerId,
        capsuleId: capsule.capsuleId,
      })
    }
  }

  private async preflightStaticSubstrate(
    files: ReturnType<IncusClient['project']>['files'],
    capsule: CapsuleSshRuntimeIdentity,
  ): Promise<void> {
    const directory = await files.get(capsule.instanceName, SSH_AUTHORIZED_KEYS_DIRECTORY)
    if (directory.type !== 'directory') {
      throw new IncusError('Capsule SSH authorized-key directory is not a regular directory.', 'CONFLICT', {
        ownerId: capsule.ownerId,
        capsuleId: capsule.capsuleId,
        path: SSH_AUTHORIZED_KEYS_DIRECTORY,
        providerType: directory.type === 'unsupported' ? directory.providerType : directory.type,
      })
    }
    this.assertMetadata(directory.metadata, capsule, SSH_AUTHORIZED_KEYS_DIRECTORY, 'directory', '0710')
    const authorizedKeys = await files.read(capsule.instanceName, SSH_AUTHORIZED_KEYS_FILE)
    this.assertMetadata(authorizedKeys.metadata, capsule, SSH_AUTHORIZED_KEYS_FILE, 'file', '0640')
  }

  private assertMetadata(
    metadata: IncusInstanceFileMetadata,
    capsule: CapsuleSshRuntimeIdentity,
    path: string,
    expectedType: 'file' | 'directory',
    expectedMode: '0640' | '0710',
  ): void {
    if (metadata.uid !== 0 || metadata.gid !== 1000 || metadata.mode !== expectedMode) {
      throw new IncusError(
        `Capsule SSH ${expectedType} does not satisfy required root ownership and mode.`,
        'CONFLICT',
        {
          ownerId: capsule.ownerId,
          capsuleId: capsule.capsuleId,
          path,
          expectedUid: 0,
          actualUid: metadata.uid,
          expectedGid: 1000,
          actualGid: metadata.gid,
          expectedMode,
          actualMode: metadata.mode,
        },
      )
    }
  }

  private async resolveRuntimeIdentity(request: SshAuthorizedKeysSyncRequest): Promise<CapsuleSshRuntimeIdentity> {
    const { capsules } = this.persistence.tables
    const [capsule] = await this.persistence.db
      .select({ id: capsules.id })
      .from(capsules)
      .where(and(eq(capsules.id, request.capsuleId), eq(capsules.ownerId, request.ownerId)))
      .limit(1)
    if (!capsule) {
      throw new IncusError('Capsule was not found for SSH authorized-key synchronization.', 'NOT_FOUND', {
        ownerId: request.ownerId,
        capsuleId: request.capsuleId,
      })
    }
    return {
      ownerId: request.ownerId,
      capsuleId: request.capsuleId,
      namespace: this.projects.getNamespace(request.ownerId),
      instanceName: capsuleInstanceName(request.capsuleId),
    }
  }
}
