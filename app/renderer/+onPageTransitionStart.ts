// https://vike.dev/onPageTransitionStart
import { transitionBus } from '@/renderer/utils/transitions'

const onPageTransitionStart = () => {
  transitionBus.emit('start')
}

export { onPageTransitionStart }
