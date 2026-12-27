<template>
  <div class="workspace-grid">
    <slot />
  </div>
</template>

<style scoped>
  .workspace-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, max(360px, 50% - 8px)), 1fr));
    gap: 16px;
  }
</style>
