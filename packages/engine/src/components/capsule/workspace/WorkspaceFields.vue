<template>
  <dl class="workspace-fields">
    <template v-for="{ label, value } in fields" :key="label">
      <n-text tag="dt" depth="3">{{ label }}</n-text>
      <n-text tag="dd" :depth="value === null ? 3 : undefined" class="field-value">
        {{ value ?? 'Not reported' }}
      </n-text>
    </template>
  </dl>
</template>

<script setup lang="ts">
  import { NText } from 'naive-ui'

  defineProps<{
    fields: Array<{ label: string; value: string | number | null }>
  }>()
</script>

<style scoped>
  .workspace-fields {
    display: grid;
    grid-template-columns: minmax(112px, max-content) minmax(0, 1fr);
    gap: 8px 16px;
    margin: 0;
  }

  .field-value {
    margin: 0;
    overflow-wrap: anywhere;
  }
</style>
