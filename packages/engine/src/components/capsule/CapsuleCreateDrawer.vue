<template>
  <n-drawer :show="show" :width="400" placement="right" @update:show="updateShow">
    <n-drawer-content title="Create Capsule" closable>
      <n-form :model="form" @submit.prevent="create">
        <n-form-item
          label="Capsule Name"
          path="name"
          :validation-status="nameError === null ? undefined : 'error'"
          :feedback="nameError ?? undefined">
          <n-input v-model:value="form.name" placeholder="e.g. sdxl-campaign" :disabled="submitting" />
        </n-form-item>
        <n-form-item label="Capsule Blueprint" path="blueprintName">
          <n-select
            v-model:value="form.blueprintName"
            :options="blueprintOptions"
            placeholder="Select a capsule blueprint"
            :disabled="submitting" />
        </n-form-item>
        <n-flex v-if="selectedBlueprint !== null" vertical :size="4" class="requirements">
          <n-text depth="3">{{ selectedBlueprint.description }}</n-text>
          <n-text depth="3">{{ gpuRequirement }}</n-text>
          <n-text v-if="selectedBlueprint.recipe !== null" depth="3">
            Uses recipe {{ selectedBlueprint.recipe.name }} (revision {{ selectedBlueprint.recipe.revision }}). The first
            capsule installs it; later capsules clone the shared installation.
          </n-text>
        </n-flex>
        <n-form-item label="CPU Limit" path="cpu">
          <n-slider
            v-model:value="form.cpu"
            :min="1"
            :max="16"
            :marks="{ 1: '1', 4: '4', 8: '8', 16: '16' }"
            :disabled="submitting" />
        </n-form-item>
        <n-form-item label="Memory Limit (GB)" path="memory">
          <n-slider
            v-model:value="form.memory"
            :min="1"
            :max="32"
            :marks="{ 1: '1', 8: '8', 16: '16', 32: '32' }"
            :disabled="submitting" />
        </n-form-item>
        <n-button
          block
          type="primary"
          attr-type="submit"
          :disabled="!valid"
          :loading="submitting"
          style="margin-top: 24px">
          Create Capsule
        </n-button>
      </n-form>
    </n-drawer-content>
  </n-drawer>
</template>

<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import { NButton, NDrawer, NDrawerContent, NFlex, NForm, NFormItem, NInput, NSelect, NSlider, NText } from 'naive-ui'
  import type { CapsuleBlueprintManifestItem } from '@qiln/core/client'
  import { useCapsuleContext } from '../../composables/useCapsuleContext'
  import { capsuleNameError } from '../../presentation'

  const props = defineProps<{
    show: boolean
    blueprints: CapsuleBlueprintManifestItem[]
  }>()

  const emit = defineEmits<{
    (event: 'update:show', value: boolean): void
    (event: 'created', capsuleId: string): void
  }>()

  const context = useCapsuleContext()
  const form = ref(initialForm())
  const submitting = computed(() => context.pending() !== null)
  const blueprintOptions = computed(() =>
    props.blueprints.map(blueprint => ({ label: blueprint.displayName, value: blueprint.name })),
  )
  const selectedBlueprint = computed(
    () => props.blueprints.find(item => item.name === form.value.blueprintName) ?? null,
  )
  const nameError = computed(() => capsuleNameError(form.value.name))
  const valid = computed(
    () => form.value.name.trim() !== '' && nameError.value === null && selectedBlueprint.value !== null,
  )
  const gpuRequirement = computed(() => {
    const count = selectedBlueprint.value?.gpuCount ?? 0
    return count === 0 ? 'No GPU required.' : `Requires ${count} GPU${count === 1 ? '' : 's'} while running.`
  })

  watch(
    () => props.show,
    show => {
      if (show) {
        form.value = initialForm()
      }
    },
  )

  function initialForm() {
    return {
      name: '',
      blueprintName: props.blueprints[0]?.name ?? '',
      cpu: 4,
      memory: 16,
    }
  }

  function updateShow(value: boolean): void {
    if (value || !submitting.value) {
      emit('update:show', value)
    }
  }

  async function create(): Promise<void> {
    const blueprint = selectedBlueprint.value
    if (!valid.value || blueprint === null) {
      return
    }
    const receipt = await context.create({
      name: form.value.name.trim(),
      blueprintName: blueprint.name,
      blueprintDigest: blueprint.digest,
      cpu: String(form.value.cpu),
      memory: `${form.value.memory}GB`,
    })
    if (receipt) {
      emit('update:show', false)
      emit('created', receipt.capsuleId)
    }
  }
</script>

<style scoped>
  .requirements {
    margin-bottom: 18px;
  }
</style>
