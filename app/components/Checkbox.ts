import { defineComponent, useId } from 'vue'
import { NCheckbox } from 'naive-ui'

export const Checkbox = defineComponent({
  name: 'Checkbox',
  extends: NCheckbox,
  setup(props, context) {
    const bindings = NCheckbox.setup?.(props, context)
    if (!bindings || !('labelId' in bindings) || typeof bindings.labelId !== 'string') {
      throw new Error('Expected NCheckbox.setup() to return a string labelId.')
    }
    // Naive UI 2.45.3 generates a random labelId. Replace it before rendering
    // so the label and aria-labelledby remain consistent across SSR and hydration.
    bindings.labelId = useId()
    return bindings
  },
})
