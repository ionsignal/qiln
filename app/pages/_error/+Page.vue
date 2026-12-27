<template>
  <div class="center">
    <div class="error-card">
      <n-result :title="error.title" :description="error.description">
        <template #icon>
          <n-text type="warning"><icon size="72" :path="mdiAlertRhombus" /></n-text>
        </template>
        <template #footer>
          <n-button tag="a" :href="action.href" ghost size="small" type="default">{{ action.label }}</n-button>
        </template>
      </n-result>
    </div>
  </div>
</template>

<script lang="ts" setup>
  import { computed } from 'vue'
  import { usePageContext } from '@/composables/usePageContext'
  import { capsulesHref } from '@/composables/useQilnNavigation'
  import { NText, NResult, NButton } from 'naive-ui'
  import { Icon } from '@/components/Icon'
  import { mdiAlertRhombus } from '@mdi/js'

  const errors = {
    401: { title: 'Authentication required', description: 'Sign in to continue.' },
    403: { title: 'Access denied', description: 'You do not have permission to view this page.' },
    404: { title: 'Page not found', description: "The page you're looking for doesn't exist." },
    410: { title: 'Resource no longer available', description: 'This resource has been removed.' },
    429: { title: 'Too many requests', description: 'Wait a moment, then try again.' },
    500: { title: 'Something went wrong', description: 'Please try again later.' },
    503: { title: 'Service unavailable', description: 'Please try again shortly.' },
  }
  const pageContext = usePageContext()
  const status = computed(() => pageContext.value.abortStatusCode ?? (pageContext.value.is404 ? 404 : 500))
  const error = computed(() => errors[status.value])
  const action = computed(() =>
    status.value === 401 ? { label: 'Sign in', href: '/login' } : { label: 'Back to capsules', href: capsulesHref },
  )
</script>

<style scoped>
  .center {
    height: calc(100vh);
    display: flex;
    justify-content: center;
    align-items: center;
  }
  .error-card {
    padding: 25px;
    max-width: 512px;
    border-radius: 8px;
    border: solid 1px #323232;
  }
</style>
