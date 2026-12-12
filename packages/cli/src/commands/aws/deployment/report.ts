import { deploymentName } from '../../../aws/deployment/volume/alias'
import {
  phase,
  cleanup,
  describe,
  resourceTally,
  keyDisclosure,
  failureDisclosure,
  healthDisclosure,
  launchDisclosure,
  volumeDisclosure,
  hostKeyDisclosure,
  type Phase,
} from '../../../aws/deployment/observe/facts'
import {
  incusFacts,
  retainedPreseed,
  storageReleased,
  unsettled as incusUnsettled,
} from '../../../aws/deployment/incus/facts'
import { removalOutcome } from '../../../aws/deployment/observe/outcome'
import { refusals } from '../../../aws/deployment/ledger/step'
import { prepared, unsettled, zfsFacts } from '../../../aws/deployment/zfs/facts'
import { released, resourceId, resources, retained, unreleased, type Resource } from '../../../aws/deployment/topology'
import { AUTHORITY_TEXT } from '../shared'
import type { Stage } from '../../../aws/deployment/handoff/stage'
import type { IncusRecord } from '../../../aws/deployment/incus/types'
import type { ZfsRecord } from '../../../aws/deployment/zfs/types'
import type { Disposition } from '../../../aws/deployment/graph'
import type { DiagnosticFact } from '../../../diagnostic/error'
import type { Deployment, Observation, ObservedState } from '../../../aws/deployment/types'
import type { Reporter, TableCell, Tone } from '../../../terminal/reporter'

interface RecordedState {
  label: string
  tone: Tone
}

const OBSERVED_STATES: readonly ObservedState[] = ['present', 'changed', 'absent']
const LIFECYCLES: Record<Disposition, string> = {
  removed: 'removed by Qiln',
  retained: 'retained by design',
  implicit: 'deleted with the instance',
  'handed-off': 'handed off to a later deployment',
}
const RECOVERY: RecordedState = { label: 'Recovery required', tone: 'danger' }
const STATES: Record<Phase, RecordedState> = {
  approved: { label: 'Approved', tone: 'neutral' },
  unattempted: { label: 'Not attempted', tone: 'warning' },
  rejected: { label: 'Rejected', tone: 'warning' },
  blocked: { label: 'Blocked', tone: 'warning' },
  returned: { label: 'Unverified', tone: 'warning' },
  partial: { label: 'Partial', tone: 'warning' },
  unresolved: { label: 'Uncertain', tone: 'danger' },
  uncertain: { label: 'Uncertain', tone: 'danger' },
  created: { label: 'Created', tone: 'warning' },
  healthy: { label: 'AWS provisioning and health verified', tone: 'success' },
  removing: { label: 'Partly removed', tone: 'warning' },
  removed: { label: 'Removed', tone: 'success' },
  retained: { label: 'Retained storage', tone: 'warning' },
  'handed-off': { label: 'Volume handed off', tone: 'neutral' },
  abandoned: { label: 'Reservation abandoned', tone: 'warning' },
  absent: { label: 'Absent', tone: 'neutral' },
}

const HANDOFF_STAGES: Record<Stage, { label: string; text: string }> = {
  none: { label: 'none', text: 'No hand-off is recorded.' },
  reserved: {
    label: 'reserved',
    text: 'The replacement reserved the retained data volume, but hand-off completion is not recorded. The previous deployment still answers for the volume.',
  },
  attaching: {
    label: 'attach unresolved',
    text: 'The volume attach of the replacement is open or uncertain. Nothing is completed or released, and the attach is never repeated.',
  },
  unfinalized: {
    label: 'completion not recorded',
    text: 'The replacement holds the volume, but the previous deployment has not recorded the completed hand-off.',
  },
  unmatched: {
    label: 'records do not match',
    text: 'The reservation and the replacement do not name each other.',
  },
  completed: {
    label: 'completed',
    text: 'The previous deployment recorded the hand-off as complete.',
  },
}

export function recordedState(record: Deployment): RecordedState {
  return record.termination === 'unconfirmed' ? RECOVERY : STATES[phase(record)]
}

export function lifecycleOf(resource: Resource): string {
  return LIFECYCLES[resource.disposition]
}

export function observationSummary(observation: Observation): string {
  const counts = OBSERVED_STATES.flatMap(state => {
    const count = observation.resources.filter(resource => resource.state === state).length
    return count > 0 ? [`${count} ${state}`] : []
  })
  return [`${observation.resources.length} recorded`, ...counts].join(' · ')
}

function recordedOutcome(record: Deployment, resource: Resource): TableCell {
  if (resource.disposition === 'handed-off') {
    return 'handed off; not observed by this record'
  }
  if (released(record, resource)) {
    return 'observed absent'
  }
  if (resource.disposition === 'retained') {
    return { text: 'retained; not removed by Qiln', tone: 'warning' }
  }
  return record.removals.length === 0 ? 'present' : 'not confirmed removed'
}

export function reportResources(reporter: Reporter, record: Deployment): void {
  const recorded = resources(record)
  if (recorded.length === 0) {
    return
  }
  reporter.section('Resources')
  reporter.table(
    ['Kind', 'ID', 'Lifecycle', 'Recorded outcome'],
    recorded.map((resource): TableCell[] => [
      resource.kind,
      resource.id,
      lifecycleOf(resource),
      recordedOutcome(record, resource),
    ]),
  )
}

export function reportDeployment(reporter: Reporter, record: Deployment): void {
  const state = recordedState(record)
  const current = phase(record)
  const historical = resources(record).length > 0 && unreleased(record).length === 0
  const unresolved = record.termination === 'unconfirmed' || current === 'unresolved' || current === 'uncertain'
  const facts: DiagnosticFact[] = [
    ['Deployment', record.id],
    ['Name', deploymentName(record.alias)],
    ['Connection', record.connection],
    ['Account', record.binding.accountId],
    ['Operator', record.binding.operator.arn],
    ['Authority', AUTHORITY_TEXT[record.binding.authority.kind]],
    ['Deployment region', record.binding.region],
    ['Approved CIDR', record.approval.cidr],
    ['Zones', record.approval.zones.map(zone => zone.name).join(', ')],
    ['Administrator CIDR', record.approval.ingress[0].cidr],
    ['Administrator account', record.approval.host.plan.bootstrap.user],
    [
      'Administrative key',
      record.adminKey === null
        ? keyDisclosure(record)
        : `${record.adminKey.algorithm} · ${keyDisclosure(record)} · generated ${record.adminKey.generatedAt}`,
    ],
    ['SSH host key', hostKeyDisclosure(record)],
    [historical ? 'VPC (historical)' : 'VPC', resourceId(record, 'create-vpc') ?? 'no identity retained'],
    ['Instance', resourceId(record, 'run-instances') ?? 'no identity retained'],
    ['Launch attempts', launchDisclosure(record)],
    ['Data volume', volumeDisclosure(record)],
    ['AWS health', healthDisclosure(record)],
    ['Recorded resources', resourceTally(record)],
    ['Recorded steps', String(record.steps.length)],
    ['Last failure', failureDisclosure(record)],
    ['Outcome', describe(record)],
  ]
  if (record.removals.length > 0) {
    facts.push(['Removal attempts', String(record.removals.length)], ['Refused removals', String(refusals(record.steps))])
  }
  if (record.latest !== null) {
    facts.push(['Last observation', `${record.latest.observedAt} · ${observationSummary(record.latest)}`])
  }
  if (record.termination === 'unconfirmed') {
    facts.push(['Child termination', 'not confirmed'])
  }
  const plan = cleanup(record)
  if (plan.status !== 'not-needed') {
    facts.push(['Cleanup', `${plan.status}: ${plan.detail}`])
  }
  reporter.section('AWS deployment')
  reporter.state('Recorded state', state.label, state.tone)
  reporter.facts(facts)
  reporter.notices([
    ...(unresolved
      ? [
          'Resources or unresolved effects may remain. No replay, adoption, deletion, rollback, or automatic recovery was attempted.',
        ]
      : []),
    ...(retained(record).length > 0
      ? [
          'Retained resources are never deleted by Qiln. They keep incurring charges for as long as they exist, including after the instance is terminated, until they are deleted outside Qiln.',
        ]
      : []),
  ])
  reportResources(reporter, record)
  if (record.removals.length > 0) {
    reporter.section('Removal outcome')
    reporter.facts(removalOutcome(record).map((row): DiagnosticFact => [row.label, `${row.state} · ${row.detail}`]))
  }
}

/**
 * The command that moves a hand-off forward from its stage, or null when
 * nothing is to be done or the operator can only inspect. A reservation that
 * still has removable resources must be removed first, because abandonment
 * refuses until nothing is left to remove.
 */
function handoffCommand(stage: Stage, previous: Deployment, replacement: Deployment | null): string | null {
  if (replacement === null) {
    return stage === 'unmatched' ? `qiln aws deployment status --id ${previous.id}` : null
  }
  switch (stage) {
    case 'reserved':
      return cleanup(replacement).status === 'eligible'
        ? `qiln aws deployment remove --id ${replacement.id}`
        : `qiln aws deployment abandon --id ${replacement.id}`
    case 'unfinalized':
    case 'unmatched':
      return `qiln aws deployment handoff --id ${replacement.id}`
    default:
      return null
  }
}

/**
 * Retained local evidence of one retained-volume hand-off. `replacement` is
 * null when the previous deployment names one that is not recorded.
 */
export function reportHandoff(
  reporter: Reporter,
  previous: Deployment,
  replacement: Deployment | null,
  stage: Stage,
): void {
  const { label, text } = HANDOFF_STAGES[stage]
  const next = handoffCommand(stage, previous, replacement)
  reporter.section('Retained volume hand-off')
  reporter.facts([
    ['Previous deployment', previous.id],
    ['Replacement deployment', replacement?.id ?? previous.successor?.to ?? 'none recorded'],
    ['Hand-off', label],
  ])
  reporter.info(text)
  if (next !== null) {
    reporter.info(`Next: ${next}`)
  }
}

/**
 * Retained preparation evidence only. Absence is not a statement about the host
 * or its data volume.
 */
export function reportZfs(reporter: Reporter, preparation: ZfsRecord | null): void {
  reporter.section('ZFS preparation')
  if (preparation === null) {
    reporter.info('No ZFS preparation evidence is retained. This does not establish the state of the host or its data volume.')
    return
  }
  reporter.facts([
    ...zfsFacts(preparation),
    [
      'Storage preparation',
      prepared(preparation)
        ? 'pool verified and scrub timer verified when last recorded; not freshly observed'
        : 'not complete',
    ],
    ['Recorded steps', String(preparation.steps.length)],
  ])
  if (unsettled(preparation).length > 0) {
    reporter.notice(
      'A preparation step has no verified outcome. Interrupted remote work may already have completed, and nothing was replayed, resumed, or rolled back.',
    )
  }
}

/**
 * Retained Incus preparation evidence only. Absence is not a statement about
 * the host or the Incus daemon. The server identity is the certificate
 * fingerprint recorded with verified initialization or preserved open, not
 * an SSH host-key fingerprint.
 */
export function reportIncus(reporter: Reporter, preparation: IncusRecord | null): void {
  reporter.section('Incus preparation')
  if (preparation === null) {
    reporter.info('No Incus preparation evidence is retained. This does not establish the state of the host or its Incus daemon.')
    return
  }
  reporter.facts([
    ...incusFacts(preparation),
    [
      'Incus server identity',
      preparation.identity === null
        ? 'not recorded'
        : `certificate SHA-256 ${preparation.identity.certificateFingerprint} · standalone · recorded with verified initialization or preserved open`,
    ],
    [
      'Baseline preparation',
      retainedPreseed(preparation) !== null && !storageReleased(preparation)
        ? 'baseline established by verified initialization or preserved open; not freshly observed'
        : 'not recorded as complete',
    ],
    ['Recorded steps', String(preparation.steps.length)],
  ])
  if (incusUnsettled(preparation).length > 0) {
    reporter.notice(
      'An Incus preparation step has no verified outcome. Interrupted remote work may already have completed, and nothing was replayed, resumed, or rolled back.',
    )
  }
}

/**
 * Preparation evidence that cannot be read degrades to this notice, so readable
 * AWS evidence stays visible. The evidence is never repaired, migrated, or
 * discarded.
 */
export function reportUnreadable(reporter: Reporter, label: string): void {
  reporter.section(`${label} preparation`)
  reporter.notice(
    `The ${label} preparation evidence is unreadable or incompatible, so conflicting work is refused. It was not repaired, migrated, or discarded.`,
  )
}
