import type { KeyboardEvent } from 'react'

/** Enter that accepts an input method composition must not submit the form. */
export function keepImeEnter(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) {
    event.preventDefault()
  }
}
