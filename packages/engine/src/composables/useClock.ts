import { onMounted, onUnmounted, ref } from 'vue'

/**
 * Local one-second display tick; it never reads the server. Null until mounted
 * so server and client markup agree.
 */
export function useClock(isTicking: () => boolean) {
  const now = ref<number | null>(null)
  let timer: ReturnType<typeof setInterval> | undefined
  onMounted(() => {
    now.value = Date.now()
    timer = setInterval(() => {
      if (isTicking()) {
        now.value = Date.now()
      }
    }, 1000)
  })
  onUnmounted(() => clearInterval(timer))
  return now
}
