type TransitionEvent = 'start' | 'finish'

type Handler = () => void

/**
 * A lightweight, dependency-free Pub/Sub Event Bus for cross-boundary
 * communication. Primarily used to trigger the Naive UI Loading Bar during Vike
 * client-side routing.
 */
class TransitionBus {
  private listeners: Record<TransitionEvent, Set<Handler>> = {
    start: new Set(),
    finish: new Set(),
  }

  on(event: TransitionEvent, handler: Handler): void {
    this.listeners[event].add(handler)
  }

  off(event: TransitionEvent, handler: Handler): void {
    this.listeners[event].delete(handler)
  }

  emit(event: TransitionEvent): void {
    this.listeners[event].forEach(handler => handler())
  }
}

export const transitionBus = new TransitionBus()
