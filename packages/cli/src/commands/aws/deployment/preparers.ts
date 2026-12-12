import { progressSink } from './progress'
import { InstallerError } from '../../../diagnostic/error'
import { approve } from '../../../terminal/approval'
import { targetOf } from '../../../aws/deployment/zfs/target'
import { ZfsPreparer } from '../../../aws/deployment/zfs/prepare'
import { IncusPreparer } from '../../../aws/deployment/incus/prepare'
import { approvalLabel as zfsApproval, reportPlan as reportZfsPlan } from './prepare/zfs'
import {
  BUNDLE_APPROVAL,
  approvalLabel as incusApproval,
  reportBundle as reportIncusBundle,
  reportPlan as reportIncusPlan,
} from './prepare/incus'
import * as lineage from '../../../aws/deployment/lineage/zfs'
import type { Dir } from '../../../state/files'
import type { Deployment } from '../../../aws/deployment/types'
import type { Prompts } from '../../../terminal/prompts'
import type { Reporter } from '../../../terminal/reporter'
import type { Remote } from '../../../transport/ssh/connections'

export interface PreparerContext {
  root: Dir
  record: Deployment
  remote: Remote
  prompts: Prompts
  reporter: Reporter
  retry: string
}

export async function openZfs({ root, record, remote, prompts, reporter, retry }: PreparerContext): Promise<ZfsPreparer> {
  const target = targetOf(record)
  if (target === null) {
    throw new InstallerError({
      code: 'INTERNAL_ERROR',
      retry,
    })
  }
  return await ZfsPreparer.open({
    root,
    deployment: record,
    target,
    recorded: await lineage.pool(root, record),
    remote,
    hooks: {
      show: (observation, plan) => reportZfsPlan(reporter, { observation, plan, target }),
      approve: plan => approve(prompts, reporter, zfsApproval(plan)),
      progress: progressSink(reporter),
    },
  })
}

export function openIncus({ root, record, remote, prompts, reporter }: PreparerContext): Promise<IncusPreparer> {
  return IncusPreparer.open({
    root,
    deployment: record,
    remote,
    hooks: {
      show: (observation, plan) => reportIncusPlan(reporter, { observation, plan }),
      approve: plan => approve(prompts, reporter, incusApproval(plan)),
      showBundle: bundle => reportIncusBundle(reporter, bundle),
      approveBundle: () => approve(prompts, reporter, BUNDLE_APPROVAL),
      progress: progressSink(reporter),
    },
  })
}
