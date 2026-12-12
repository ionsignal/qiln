import { AWS_SPEC } from './aws/spec'
import { Command, Option } from 'commander'
import { InstallerError } from './diagnostic/error'
import {
  convertAwsDeploymentCreateOptions,
  convertAwsDeploymentOptions,
  convertAwsOptions,
  convertInstallationConfigureOptions,
  convertInstallationSelector,
  convertReassignSelector,
} from './input'
import { configureHelp, type HelpContent } from './terminal/help'
import { Reporter, type ColorMode, type OutputStream } from './terminal/reporter'
import * as help from './commands/help'
import * as awsHelp from './commands/aws/help'
import * as deploymentHelp from './commands/aws/deployment/help'
import * as installationHelp from './commands/installation/help'
import * as aws from './commands/aws'
import * as installation from './commands/installation'
import type { CommanderError, OptionValues } from 'commander'

declare const __QILN_CLI_VERSION__: string

export interface GlobalOptions {
  color: ColorMode
}

export interface ProgramOutput {
  write(text: string, stream: OutputStream): void
}

/**
 * Starts one operational command: records it, prepares its reporter, refuses a
 * privileged invocation, and prints the header.
 */
export type Enter = (title: string, tagline: string, color: ColorMode) => Reporter

interface Entry {
  name: string
  description: string
  summary: string
  help: HelpContent
}

interface Leaf extends Entry {
  tagline: string
}

interface Bound<Input, Options> {
  options(command: Command): void
  parse(input: Input): Options
  run(options: Options, reporter: Reporter): void | Promise<void>
}

function addSingleOption(command: Command, option: Option): void {
  let supplied = false
  command.addOption(option)
  command.on(`option:${option.name()}`, () => {
    if (supplied) {
      const flag = `--${option.name()}`
      throw new InstallerError({
        code: 'DUPLICATE_ARGUMENT',
        facts: [['Option', flag]],
        retry: 'qiln --help',
      })
    }
    supplied = true
  })
}

function addDeploymentOptions(command: Command, defaulted = false): void {
  addSingleOption(command, new Option('--id <deployment-id>', 'Select the AWS deployment by its immutable ID.'))
  addSingleOption(
    command,
    new Option(
      '--alias <alias>',
      `Select the AWS deployment by its local alias${defaulted ? ` (default: ${AWS_SPEC.deployment.defaultName})` : ''}.`,
    ),
  )
}

function addTargetOptions(command: Command): void {
  addSingleOption(command, new Option('--local', 'Select the installation on this machine.'))
  addDeploymentOptions(command)
}

function addDefaultedDeploymentOptions(command: Command): void {
  addDeploymentOptions(command, true)
}

function addInstallOptions(command: Command): void {
  addSingleOption(
    command,
    new Option(
      '--source <checkout>',
      'Select the canonical Qiln Git checkout root on this machine. Required with --local, and refused for an AWS target, which manages its own checkout.',
    ),
  )
  addSingleOption(
    command,
    new Option(
      '--domain <name>',
      'Select the public DNS name that the root edge forwards to the local orchestrator. Required with --local, and refused for an AWS target, which registers its own name.',
    ),
  )
  addSingleOption(
    command,
    new Option('--image <alias-or-fingerprint>', 'Select an existing local image alias or full lowercase fingerprint.'),
  )
  addSingleOption(
    command,
    new Option('--image-meta <metadata>', 'Select the metadata artifact for explicit split-image replacement.'),
  )
  addSingleOption(
    command,
    new Option('--image-rootfs <rootfs>', 'Select the rootfs artifact for explicit split-image replacement.'),
  )
  addSingleOption(
    command,
    new Option('--authorized-keys <roster>', 'Select the developer-owned orchestrator SSH public-key roster.'),
  )
}

function nameOption(description: string): Option {
  return new Option('--name <name>', description)
}

/**
 * The command path below the program, which is also its header title.
 */
function pathOf(command: Command): string {
  const names: string[] = []
  for (let current = command; current.parent; current = current.parent) {
    names.unshift(current.name())
  }
  return names.join(' ')
}

/**
 * Each invocation receives a fresh program so parsed values and duplicate
 * detection cannot leak into another execution. Every leaf converts its options
 * first and enters afterwards, so an invalid option is reported before any
 * header is printed.
 */
export function createProgram(enter: Enter, output: ProgramOutput): Command {
  const program = new Command()
  program
    .name('qiln')
    .description('Manage the Qiln development installation, AWS operator connections, and AWS deployments.')
    .version(__QILN_CLI_VERSION__, '-v, --version', 'Display the Qiln version.')
    .helpOption('-h, --help', 'Display help.')
    .helpCommand(false)
    .allowExcessArguments(false)
    .showHelpAfterError(false)
    .showSuggestionAfterError(false)
    .exitOverride()
    .configureOutput({
      writeOut: text => output.write(text, 'stdout'),
      writeErr: text => output.write(text, 'stderr'),
      outputError: () => {},
    })
  addSingleOption(
    program,
    new Option('--color <mode>', 'Control ANSI color output.').choices(['auto', 'always', 'never']).default('auto'),
  )
  const color = (): ColorMode => program.opts<GlobalOptions>().color
  const describeHelp = configureHelp(program, () => new Reporter({ color: color() }))
  describeHelp(program, help.root())

  const add = (parent: Command, entry: Entry): Command => {
    const command = parent.command(entry.name).description(entry.description).summary(entry.summary)
    describeHelp(command, entry.help)
    return command
  }
  const bare = (parent: Command, entry: Leaf, run: (reporter: Reporter) => void | Promise<void>): void => {
    const command = add(parent, entry)
    command.action(() => run(enter(pathOf(command), entry.tagline, color())))
  }
  const leaf = <Input extends OptionValues, Options>(parent: Command, entry: Leaf & Bound<Input, Options>): void => {
    const command = add(parent, entry)
    entry.options(command)
    command.action(() => {
      const options = entry.parse(command.opts<Input>())
      return entry.run(options, enter(pathOf(command), entry.tagline, color()))
    })
  }

  const installationGroup = add(program, {
    name: 'installation',
    description:
      'Inspect and configure the Qiln development installation on this machine or on a prepared AWS deployment.',
    summary: 'Inspect and configure installations.',
    help: installationHelp.group,
  })
  bare(
    installationGroup,
    {
      name: 'list',
      description: 'List registered installations from retained local records, without contacting any target.',
      summary: 'List local installation records.',
      tagline: 'registered installations',
      help: installationHelp.list,
    },
    installation.list,
  )
  leaf(installationGroup, {
    name: 'status',
    description: 'Report the retained evidence of one installation without contacting its target or taking a lock.',
    summary: 'Report local installation evidence.',
    tagline: 'local installation evidence',
    help: installationHelp.status,
    options: addTargetOptions,
    parse: convertInstallationSelector,
    run: installation.status,
  })
  leaf(installationGroup, {
    name: 'inspect',
    description:
      'Inspect a target, its Incus daemon, its storage and network, and any registered installation, without changes.',
    summary: 'Inspect a target without changes.',
    tagline: 'read-only target preflight',
    help: installationHelp.inspect,
    options: addTargetOptions,
    parse: convertInstallationSelector,
    run: installation.inspect,
  })
  leaf(installationGroup, {
    name: 'configure',
    description:
      'Configure and verify the Qiln installation on the selected target, then, after a separate approval, start the orchestrator.',
    summary: 'Configure and start the installation.',
    tagline: 'installation configuration and startup',
    help: installationHelp.configure,
    options: command => {
      addTargetOptions(command)
      addInstallOptions(command)
    },
    parse: convertInstallationConfigureOptions,
    run: ({ selector, options }, reporter) => installation.configure(selector, options, reporter),
  })
  leaf(installationGroup, {
    name: 'reassign',
    description:
      'Validate an installation against a replacement AWS deployment that holds its retained volume and, after approval, record it as the current host.',
    summary: 'Move the installation to a replacement host.',
    tagline: 'approved host reassignment',
    help: installationHelp.reassign,
    options: command => addDeploymentOptions(command),
    parse: convertReassignSelector,
    run: installation.reassign,
  })

  const awsGroup = add(program, {
    name: 'aws',
    description: 'Manage Qiln-owned local AWS operator connections and approved host deployments.',
    summary: 'Manage AWS connections and deployments.',
    help: awsHelp.group,
  })
  leaf(awsGroup, {
    name: 'connect',
    description: 'Save a verified operator login and offer approved creation or permission-only bootstrap.',
    summary: 'Connect an operator and review Qiln-managed permissions.',
    tagline: 'guided AWS sign-in',
    help: awsHelp.connect,
    options: command =>
      addSingleOption(command, nameOption(`Select a connection name (default: ${AWS_SPEC.defaultName}).`)),
    parse: convertAwsOptions,
    run: aws.connect,
  })
  leaf(awsGroup, {
    name: 'status',
    description: 'Verify saved AWS operator identities against their recorded account, ARN, and user ID.',
    summary: 'Verify saved connections; credentials may refresh.',
    tagline: 'operator identity verification',
    help: awsHelp.status,
    options: command => addSingleOption(command, nameOption('Inspect one connection; otherwise inspect all.')),
    parse: convertAwsOptions,
    run: aws.status,
  })
  leaf(awsGroup, {
    name: 'disconnect',
    description: 'Remove one Qiln-owned local AWS connection and authentication cache after confirmation.',
    summary: 'Remove a local connection after confirmation.',
    tagline: 'local connection removal',
    help: awsHelp.disconnect,
    options: command =>
      addSingleOption(
        command,
        nameOption(`Select the local connection to remove (default: ${AWS_SPEC.defaultName}).`),
      ),
    parse: convertAwsOptions,
    run: aws.disconnect,
  })

  const deploymentGroup = add(awsGroup, {
    name: 'deployment',
    description: 'Create one approved AWS host, and inspect or remove retained deployments.',
    summary: 'Create a host; manage retained deployments.',
    help: deploymentHelp.group,
  })
  leaf(deploymentGroup, {
    name: 'create',
    description:
      'Review one proposed host from read-only AWS discovery and, after approval, provision it and verify AWS health.',
    summary: 'Create one approved host.',
    tagline: 'approved host creation',
    help: deploymentHelp.create,
    options: command => {
      addSingleOption(command, nameOption(`Select the connection (default: ${AWS_SPEC.defaultName}).`))
      addSingleOption(
        command,
        new Option(
          '--alias <alias>',
          `Select the local alias for the deployment (default: ${AWS_SPEC.deployment.defaultName}).`,
        ),
      )
    },
    parse: convertAwsDeploymentCreateOptions,
    run: aws.deployment.create,
  })
  leaf(deploymentGroup, {
    name: 'status',
    description: 'Report the retained evidence for one deployment without authenticating or calling AWS.',
    summary: 'Report local deployment evidence.',
    tagline: 'local deployment evidence',
    help: deploymentHelp.status,
    options: addDefaultedDeploymentOptions,
    parse: convertAwsDeploymentOptions,
    run: aws.deployment.status,
  })
  bare(
    deploymentGroup,
    {
      name: 'list',
      description: 'List every retained deployment with its recorded state, without authenticating or calling AWS.',
      summary: 'List local deployment evidence.',
      tagline: 'retained deployments',
      help: deploymentHelp.list,
    },
    aws.deployment.list,
  )
  leaf(deploymentGroup, {
    name: 'inspect',
    description:
      'Authenticate as the recorded operator and retain a fresh observation and, when due, one AWS health read.',
    summary: 'Retain a fresh observation.',
    tagline: 'fresh deployment observation',
    help: deploymentHelp.inspect,
    options: addDefaultedDeploymentOptions,
    parse: convertAwsDeploymentOptions,
    run: aws.deployment.inspect,
  })
  leaf(deploymentGroup, {
    name: 'verify',
    description:
      'Retain the host-key pin if needed, then run fixed read-only probes over the pinned SSH connection against the basic guest baseline.',
    summary: 'Verify the basic guest baseline.',
    tagline: 'read-only guest baseline',
    help: deploymentHelp.verify,
    options: addDefaultedDeploymentOptions,
    parse: convertAwsDeploymentOptions,
    run: aws.deployment.verify,
  })
  leaf(deploymentGroup, {
    name: 'prepare',
    description:
      'Prepare ZFS and Incus on the host over the pinned SSH connection, applying each displayed plan only after approval; a fresh installation approves its Incus capture, open, and initialization together.',
    summary: 'Prepare ZFS and Incus after approval.',
    tagline: 'approved ZFS and Incus preparation',
    help: deploymentHelp.prepare,
    options: addDefaultedDeploymentOptions,
    parse: convertAwsDeploymentOptions,
    run: aws.deployment.prepare,
  })
  leaf(deploymentGroup, {
    name: 'ssh',
    description:
      'Reserved for an interactive administrative session. It is not available yet and stops with an explanation.',
    summary: 'Unavailable: interactive administrative SSH.',
    tagline: 'interactive session (unavailable)',
    help: deploymentHelp.ssh,
    options: addDefaultedDeploymentOptions,
    parse: convertAwsDeploymentOptions,
    run: () => aws.deployment.ssh(),
  })
  leaf(deploymentGroup, {
    name: 'handoff',
    description:
      'Record the missing local hand-off evidence of a replacement that reuses a retained data volume, without calling AWS.',
    summary: 'Settle the retained-volume hand-off.',
    tagline: 'local retained-volume hand-off evidence',
    help: deploymentHelp.handoff,
    options: addDefaultedDeploymentOptions,
    parse: convertAwsDeploymentOptions,
    run: aws.deployment.handoff,
  })
  leaf(deploymentGroup, {
    name: 'abandon',
    description:
      'Release a replacement’s reservation of a retained data volume after a fresh observation shows it available and unattached.',
    summary: 'Abandon a retained-volume reservation.',
    tagline: 'approved reservation release',
    help: deploymentHelp.abandon,
    options: addDefaultedDeploymentOptions,
    parse: convertAwsDeploymentOptions,
    run: aws.deployment.abandon,
  })
  leaf(deploymentGroup, {
    name: 'remove',
    description:
      'Approve and remove the removable recorded resources and retain evidence of their absence; retained storage is not removed.',
    summary: 'Remove one approved deployment.',
    tagline: 'approved deployment removal',
    help: deploymentHelp.remove,
    options: addDefaultedDeploymentOptions,
    parse: convertAwsDeploymentOptions,
    run: aws.deployment.remove,
  })
  return program
}

/**
 * Commander diagnostics are mapped only after parsing has stopped. Its error
 * writer is suppressed, leaving the existing Qiln renderer authoritative.
 */
export function parserFailure(error: CommanderError): InstallerError {
  if (error.code === 'commander.invalidArgument') {
    return new InstallerError({
      code: 'INVALID_COLOR_MODE',
      facts: [['Option', '--color']],
      retry: 'qiln --help',
    })
  }
  if (error.code === 'commander.unknownCommand') {
    return new InstallerError({
      code: 'UNKNOWN_COMMAND',
      retry: 'qiln --help',
    })
  }
  return new InstallerError({
    code: 'INVALID_ARGUMENT',
    retry: 'qiln --help',
  })
}
