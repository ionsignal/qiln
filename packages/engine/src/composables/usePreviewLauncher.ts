import { computed } from 'vue'
import { openablePreviews } from '../presentation'
import { useCapsuleContext } from './useCapsuleContext'
import type { DropdownOption } from 'naive-ui'
import type { CapsuleSummary } from '@qiln/core/client'

/**
 * Previews that can be opened now. Links are withheld while the capsule is
 * offline, an operation is in progress, or the displayed state may be outdated.
 */
export function usePreviewLauncher(summary: () => CapsuleSummary) {
  const { refreshError } = useCapsuleContext()
  const previews = computed(() => {
    const { capsule, operation, previews } = summary()
    return capsule.runtimeStatus === 'online' && operation === null && refreshError.value === null
      ? openablePreviews(previews)
      : []
  })
  const options = computed(() =>
    previews.value.map<DropdownOption>(preview => ({ key: preview.previewUrl, label: preview.applicationName })),
  )
  function open(url: string): void {
    window.open(url, '_blank', 'noopener,noreferrer')
  }
  return { previews, options, open }
}
