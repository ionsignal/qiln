
import { isTRPCClientError } from '@trpc/client'
import type { useTRPC } from '@/composables/useTRPC'

type Trpc = ReturnType<typeof useTRPC>

/**
 * SSH state is auxiliary, so an unavailable SSH authority reads as null instead
 * of failing the page. NOT_FOUND means the access fence is uninitialized; any
 * other failure is logged so it cannot pass as absence.
 */
async function readSshAccess(trpc: Trpc, capsuleId: string) {
  try {
    return await trpc.ssh.access.get.query({ capsuleId })
  } catch (error: unknown) {
    if (!(isTRPCClientError(error) && error.data?.code === 'NOT_FOUND')) {
      console.error('[Qiln Admin] SSH access read failed:', error)
    }
    return null
  }
}

/**
 * Reads everything the capsule page displays in one parallel pass.
 */
export async function readCapsule(trpc: Trpc, capsuleId: string) {
  const [detail, snapshots, sshAccess] = await Promise.all([
    trpc.engine.capsule.detail.query({ capsuleId }),
    trpc.engine.snapshot.list.query({ capsuleId }),
    readSshAccess(trpc, capsuleId),
  ])
  return { detail, snapshots, sshAccess }
}
