import { z } from 'zod'
import {
  CapsuleBlueprintFileDefinitionSchema,
  CapsuleBlueprintIdentifierSchema,
  CapsuleBlueprintRuntimeSchema,
  CapsuleBlueprintVolumeDefinitionSchema,
} from './provision'
import { DEFAULT_CAPSULE_BLUEPRINT_NAME, CapsuleBlueprintDigestSchema } from './catalog'
import { CapsuleBlueprintSnapshotSchema } from './snapshot'
import { classifyAbsolutePosixPathRelationship } from '../posix'
import { SEED_BUILD_VOLUME_PREFIX } from '../seed/build'
import { SeedRecipeRequirementSchema } from '../seed/recipe'
import { CapsuleBlueprintApplicationSchema } from './application'

export const CAPSULE_BLUEPRINT_SCHEMA_VERSION = 1 as const

const RESERVED_DEVICE_NAME = /^(?:root|eth0|gpu[0-9]+)$/
const CLOUD_INIT_CONFIG = /^(?:cloud-init\.|user\.(?:user-data|vendor-data|network-config|meta-data)$)/

export const CapsuleBlueprintSchema = z
  .object({
    schema_version: z.literal(CAPSULE_BLUEPRINT_SCHEMA_VERSION),
    name: CapsuleBlueprintIdentifierSchema,
    display_name: z.string().trim().min(1),
    description: z.string().trim().min(1),
    image_alias: z.string().trim().min(1),
    provisioning: z
      .object({
        volumes: z.array(CapsuleBlueprintVolumeDefinitionSchema).default([]),
        files: z.array(CapsuleBlueprintFileDefinitionSchema).default([]),
      })
      .strict()
      .default({ volumes: [], files: [] }),
    runtime: CapsuleBlueprintRuntimeSchema,
    snapshot: CapsuleBlueprintSnapshotSchema,
    applications: z.array(CapsuleBlueprintApplicationSchema).min(1),
    recipe: SeedRecipeRequirementSchema.optional(),
  })
  .strict()
  .superRefine((blueprint, context) => {
    const volumeIndexes = new Map<string, number>()
    const mountIndexes = new Map<string, number>()
    const volumes = blueprint.provisioning.volumes.map((volume, index) => ({
      volume,
      index,
    }))
    for (const { volume, index } of volumes) {
      const existingVolumeIndex = volumeIndexes.get(volume.name)
      if (existingVolumeIndex !== undefined) {
        context.addIssue({
          code: 'custom',
          path: ['provisioning', 'volumes', index, 'name'],
          message: `Duplicate provisioning volume name '${volume.name}' already appears at index ${existingVolumeIndex}.`,
        })
      } else {
        volumeIndexes.set(volume.name, index)
      }
      if (RESERVED_DEVICE_NAME.test(volume.name)) {
        context.addIssue({
          code: 'custom',
          path: ['provisioning', 'volumes', index, 'name'],
          message: `Volume name '${volume.name}' conflicts with a Worker-managed device.`,
        })
      }
      if (volume.type === 'clone' && volume.source.volume.startsWith(SEED_BUILD_VOLUME_PREFIX)) {
        context.addIssue({
          code: 'custom',
          path: ['provisioning', 'volumes', index, 'source', 'volume'],
          message: 'Worker-managed seeds must be selected through a reviewed recipe requirement.',
        })
      }
      const existingMountIndex = mountIndexes.get(volume.mount_path)
      if (existingMountIndex !== undefined) {
        context.addIssue({
          code: 'custom',
          path: ['provisioning', 'volumes', index, 'mount_path'],
          message: `Duplicate provisioning mount path '${volume.mount_path}' already appears at index ${existingMountIndex}.`,
        })
      } else {
        mountIndexes.set(volume.mount_path, index)
      }
      const workspaceRelationship = classifyAbsolutePosixPathRelationship(volume.mount_path, '/workspace')
      if (workspaceRelationship === 'equal' || workspaceRelationship === 'ancestor') {
        context.addIssue({
          code: 'custom',
          path: ['provisioning', 'volumes', index, 'mount_path'],
          message: "Volume mounts cannot equal or contain '/workspace'; it must remain an ordinary rootfs directory.",
        })
      }
    }
    const managedVolumes = volumes.filter(({ volume }) => volume.type !== 'bind')
    const bindMounts = volumes.filter(({ volume }) => volume.type === 'bind')

    /**
     * Managed volumes are independent storage boundaries. Nested managed mounts
     * would obscure which volume owns visible branch state and whether that
     * state participates in snapshot restoration.
     */
    for (let leftIndex = 0; leftIndex < managedVolumes.length; leftIndex++) {
      const left = managedVolumes[leftIndex]!
      for (let rightIndex = leftIndex + 1; rightIndex < managedVolumes.length; rightIndex++) {
        const right = managedVolumes[rightIndex]!
        if (classifyAbsolutePosixPathRelationship(left.volume.mount_path, right.volume.mount_path) === 'disjoint') {
          continue
        }
        context.addIssue({
          code: 'custom',
          path: ['provisioning', 'volumes', right.index, 'mount_path'],
          message: `Managed volumes '${left.volume.name}' and '${right.volume.name}' must have disjoint mount paths.`,
        })
      }
    }

    /**
     * Bind mounts may be disjoint from managed volumes or nested beneath them.
     * A bind mount equal to or containing a managed volume would shadow the
     * restored branch state.
     */
    for (const { volume: bind, index } of bindMounts) {
      for (const { volume: managed } of managedVolumes) {
        const relationship = classifyAbsolutePosixPathRelationship(bind.mount_path, managed.mount_path)
        if (relationship !== 'equal' && relationship !== 'ancestor') {
          continue
        }
        context.addIssue({
          code: 'custom',
          path: ['provisioning', 'volumes', index, 'mount_path'],
          message: `Bind mount '${bind.name}' cannot equal or contain managed volume '${managed.name}'.`,
        })
      }
    }

    /**
     * Provisioning initializes rootfs paths and writable versioned empty
     * volumes only. Recipe contents must be identical for builders and
     * consumers, so personalization never writes into the installation volume.
     */
    const filePaths = new Set<string>()
    blueprint.provisioning.files.forEach((file, index) => {
      if (filePaths.has(file.path)) {
        context.addIssue({
          code: 'custom',
          path: ['provisioning', 'files', index, 'path'],
          message: `Duplicate provisioning path '${file.path}'.`,
        })
      }
      filePaths.add(file.path)
      for (const { volume } of volumes) {
        const relationship = classifyAbsolutePosixPathRelationship(file.path, volume.mount_path)
        if (relationship === 'ancestor' && file.type !== 'directory') {
          context.addIssue({
            code: 'custom',
            path: ['provisioning', 'files', index, 'path'],
            message: `Provisioning file '${file.path}' would obstruct volume '${volume.name}'.`,
          })
        }
        if (relationship !== 'equal' && relationship !== 'descendant') {
          continue
        }
        if (volume.name === blueprint.recipe?.volume) {
          context.addIssue({
            code: 'custom',
            path: ['provisioning', 'files', index, 'path'],
            message: `Provisioning path '${file.path}' targets the recipe installation volume.`,
          })
          continue
        }
        if (volume.type === 'empty' && volume.versioned && !volume.readonly) {
          continue
        }
        context.addIssue({
          code: 'custom',
          path: ['provisioning', 'files', index, 'path'],
          message: `Provisioning path '${file.path}' requires a rootfs path or writable versioned empty volume.`,
        })
      }
    })
    const applicationIndexes = new Map<string, number>()
    blueprint.applications.forEach((application, index) => {
      const existingIndex = applicationIndexes.get(application.name)
      if (existingIndex !== undefined) {
        context.addIssue({
          code: 'custom',
          path: ['applications', index, 'name'],
          message: `Blueprint application '${application.name}' already appears at index ${existingIndex}.`,
        })
      } else {
        applicationIndexes.set(application.name, index)
      }
    })

    /**
     * Installation happens before personalization, without additional storage
     * devices. The installation path must remain an independent workspace
     * boundary on subsequent capsule boots.
     */
    const { recipe } = blueprint
    if (!recipe) {
      return
    }
    const target = blueprint.provisioning.volumes.find(volume => volume.name === recipe.volume)
    if (!target || target.type !== 'empty' || !target.versioned || target.readonly) {
      context.addIssue({
        code: 'custom',
        path: ['recipe', 'volume'],
        message: `Recipe volume '${recipe.volume}' must name a writable, versioned empty volume.`,
      })
      return
    }
    if (classifyAbsolutePosixPathRelationship(target.mount_path, '/workspace') !== 'descendant') {
      context.addIssue({
        code: 'custom',
        path: ['recipe', 'volume'],
        message: 'Recipe installation volumes must be mounted beneath /workspace.',
      })
    }
    for (const { volume, index } of bindMounts) {
      if (classifyAbsolutePosixPathRelationship(volume.mount_path, target.mount_path) !== 'disjoint') {
        context.addIssue({
          code: 'custom',
          path: ['provisioning', 'volumes', index, 'mount_path'],
          message: 'Bind mounts must not overlap the recipe installation volume.',
        })
      }
    }
    for (const key of Object.keys(blueprint.runtime.config)) {
      if (CLOUD_INIT_CONFIG.test(key)) {
        context.addIssue({
          code: 'custom',
          path: ['runtime', 'config', key],
          message: 'Recipe-backed Blueprints cannot depend on capsule-specific first-boot cloud-init configuration.',
        })
      }
    }
  })

/**
 * Server-side resolved blueprint pin.
 *
 * The registry produces this value after verifying a reviewed catalog digest.
 * Accepted operations persist the full blueprint so execution does not depend
 * on later mutable YAML catalog state.
 */
export const CapsuleBlueprintPinSchema = z
  .object({
    name: z.string(),
    digest: CapsuleBlueprintDigestSchema,
    blueprint: CapsuleBlueprintSchema,
  })
  .strict()

export type CapsuleBlueprint = z.infer<typeof CapsuleBlueprintSchema>
export type CapsuleBlueprintPin = z.infer<typeof CapsuleBlueprintPinSchema>

export { DEFAULT_CAPSULE_BLUEPRINT_NAME }
