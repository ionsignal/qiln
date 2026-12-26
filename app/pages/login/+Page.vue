<template>
  <div class="login-page">
    <div class="brand-panel" aria-hidden="true" />
    <main class="auth-panel" :style="{ backgroundColor: themeVars.cardColor }">
      <n-h1>Sign in</n-h1>
      <n-form
        ref="formRef"
        :model="form"
        :rules="rules"
        :disabled="isSubmitting"
        size="large"
        method="post"
        novalidate
        @submit.prevent="login">
        <n-form-item path="email" label="Email" :label-props="{ for: 'login-email' }">
          <n-input
            v-model:value="form.email"
            autofocus
            placeholder="you@example.com"
            :input-props="{
              id: 'login-email',
              name: 'email',
              type: 'email',
              autocomplete: 'username',
              autocapitalize: 'none',
              spellcheck: false,
            }" />
        </n-form-item>
        <n-form-item path="password" label="Password" :label-props="{ for: 'login-password' }">
          <n-input
            ref="passwordRef"
            v-model:value="form.password"
            type="password"
            show-password-on="click"
            placeholder="Enter your password"
            :input-props="{
              id: 'login-password',
              name: 'password',
              autocomplete: 'current-password',
            }" />
        </n-form-item>
        <n-button
          block
          strong
          type="primary"
          size="large"
          attr-type="submit"
          :loading="isSubmitting"
          :disabled="!isMounted || isSubmitting">
          {{ isSubmitting ? 'Signing in…' : 'Sign in' }}
        </n-button>
      </n-form>
      <n-divider>Need an account?</n-divider>
      <n-button
        block
        secondary
        strong
        size="large"
        :disabled="isSubmitting"
        @click="message.info('Access requests are not available yet.')">
        Request access
      </n-button>
    </main>
  </div>
</template>

<script setup lang="ts">
  import { nextTick, onMounted, ref } from 'vue'
  import { NButton, NDivider, NForm, NFormItem, NH1, NInput, useMessage, useThemeVars } from 'naive-ui'
  import { usePageContext } from '@/composables/usePageContext'
  import { useTRPC } from '@/composables/useTRPC'
  import { isTRPCClientError } from '@trpc/client'
  import type { FormInst, FormRules, InputInst } from 'naive-ui'

  const pageContext = usePageContext()
  const trpc = useTRPC(pageContext.value)
  const themeVars = useThemeVars()
  const message = useMessage()
  const formRef = ref<FormInst | null>(null)
  const passwordRef = ref<InputInst | null>(null)
  const isMounted = ref(false)
  const isSubmitting = ref(false)

  const form = ref({
    email: '',
    password: '',
  })

  const rules: FormRules = {
    email: [
      { required: true, message: 'Enter your email address.', trigger: ['input', 'blur'] },
      { type: 'email', message: 'Enter a valid email address.', trigger: 'blur' },
    ],
    password: [{ required: true, message: 'Enter your password.', trigger: ['input', 'blur'] }],
  }

  onMounted(() => {
    isMounted.value = true
  })

  async function login(): Promise<void> {
    if (isSubmitting.value || !formRef.value) return
    form.value.email = form.value.email.trim()
    try {
      await formRef.value.validate()
    } catch {
      return
    }
    isSubmitting.value = true
    try {
      await trpc.auth.login.mutate(form.value)
      message.success('Signed in successfully.')
      window.location.assign('/admin/capsules')
    } catch (error: unknown) {
      message.error(isTRPCClientError(error) ? error.message : 'Unable to sign in. Please try again.')
      isSubmitting.value = false
      await nextTick()
      passwordRef.value?.focus()
    }
  }
</script>

<style scoped>
  .login-page {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
    min-height: 100%;
  }

  .brand-panel {
    position: relative;
    overflow: hidden;
  }

  .brand-panel::before {
    content: '';
    position: absolute;
    bottom: 50%;
    left: 0;
    width: 125%;
    aspect-ratio: 1;
    transform: translate(-25%, 50%);
    background: linear-gradient(45deg, rgba(255, 255, 255, 0.04) 50%, rgba(255, 255, 255, 0.08));
    mask: url('@/assets/logo.svg') center / contain no-repeat;
  }

  .auth-panel {
    display: grid;
    grid-template-columns: minmax(0, 360px);
    place-content: center;
    padding: 24px;
  }

  @media (max-width: 815px) {
    .brand-panel {
      display: none;
    }
  }
</style>
