<template>
  <span class="status-dot" :class="{ 'is-pulsing': pulse }" :data-tone="tone" aria-hidden="true" />
</template>

<script setup lang="ts">
  import type { StatePresentation } from '../../presentation'

  defineProps<{
    tone: StatePresentation['tone']
    pulse?: boolean
  }>()
</script>

<style scoped>
  .status-dot {
    width: 6px;
    height: 6px;
    flex-shrink: 0;
    border-radius: 50%;
    background-color: currentColor;
    opacity: 0.45;
  }

  .status-dot[data-tone='success'] {
    background-color: var(--qiln-telemetry-healthy);
    opacity: 1;
  }

  .status-dot[data-tone='info'] {
    background-color: var(--qiln-telemetry-cool);
    opacity: 1;
  }

  .status-dot[data-tone='warning'] {
    background-color: var(--qiln-telemetry-elevated);
    opacity: 1;
  }

  .status-dot[data-tone='error'] {
    background-color: var(--qiln-telemetry-critical);
    opacity: 1;
  }

  .status-dot.is-pulsing {
    animation: status-pulse 2s ease-in-out infinite;
  }

  @keyframes status-pulse {
    0%,
    100% {
      opacity: 1;
      transform: scale(1);
    }
    50% {
      opacity: 0.4;
      transform: scale(0.75);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .status-dot.is-pulsing {
      animation: none;
    }
  }
</style>
