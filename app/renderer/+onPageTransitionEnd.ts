// https://vike.dev/onPageTransitionEnd
import { transitionBus } from '@/renderer/utils/transitions'

const onPageTransitionEnd = () => {
  transitionBus.emit('finish')
}

export { onPageTransitionEnd }
