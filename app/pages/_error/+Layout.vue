<template>
  <n-config-provider :theme="darkTheme" :locale="enUS" :date-locale="dateEnUS" :theme-overrides="adminThemeOverrides">
    <n-global-style />
    <n-layout position="absolute">
      <slot />
    </n-layout>
  </n-config-provider>
</template>

<script lang="ts" setup>
  import 'vfonts/Roboto.css'
  import 'vfonts/FiraCode.css'
  import { NConfigProvider, NGlobalStyle, NLayout, darkTheme, enUS, dateEnUS } from 'naive-ui'
  import { adminThemeOverrides } from '@/renderer/layout/adminThemeOverrides'
</script>
