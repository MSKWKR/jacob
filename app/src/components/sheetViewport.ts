const NON_KEYBOARD_INPUTS = new Set([
  'button',
  'submit',
  'reset',
  'checkbox',
  'radio',
  'file',
  'range',
  'color',
  'image',
  'hidden',
])

/** True when `el` is an editable field that brings up a software keyboard on touch devices. */
export function isKeyboardField(el: Element | null): boolean {
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled
  if (el instanceof HTMLInputElement) {
    return !el.readOnly && !el.disabled && !NON_KEYBOARD_INPUTS.has(el.type)
  }
  return false
}

/**
 * Only clamp a modal sheet to `visualViewport.height` while an editable field inside the sheet
 * itself has focus. Otherwise opening a sheet while a background keyboard is still dismissing
 * would render only the top half until the keyboard finishes sliding away.
 */
export function trackSheetViewport(element: HTMLDialogElement): () => void {
  const viewport = window.visualViewport
  if (!viewport) return () => {}

  const sync = (target: Element | null) => {
    if (target && element.contains(target) && isKeyboardField(target)) {
      element.style.setProperty('--visible', `${viewport.height}px`)
    } else {
      element.style.removeProperty('--visible')
    }
  }

  const onViewport = () => sync(document.activeElement)
  const onFocusOut = (event: FocusEvent) =>
    sync(event.relatedTarget instanceof Element ? event.relatedTarget : null)

  onViewport()
  viewport.addEventListener('resize', onViewport)
  element.addEventListener('focusin', onViewport)
  element.addEventListener('focusout', onFocusOut)
  return () => {
    viewport.removeEventListener('resize', onViewport)
    element.removeEventListener('focusin', onViewport)
    element.removeEventListener('focusout', onFocusOut)
    element.style.removeProperty('--visible')
  }
}
