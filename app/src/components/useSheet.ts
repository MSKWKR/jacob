import { useLayoutEffect, useRef, type MouseEvent, type SyntheticEvent } from 'react'
import { prefersReducedMotion } from '../lib/motion'
import { trackSheetViewport } from './sheetViewport'

export function useSheet(onClose: () => void) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const afterClose = useRef<(() => void) | undefined>(undefined)

  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    // Focusing a field instead would open the keyboard before anything is chosen.
    heading.current?.focus({ preventScroll: true })
    const stopTracking = trackSheetViewport(element)
    return () => {
      stopTracking()
      element.close()
    }
  }, [])

  function requestClose(done?: () => void) {
    const element = dialog.current
    if (!element?.open || element.dataset.closing) return
    afterClose.current = done
    if (prefersReducedMotion()) {
      element.close()
      return
    }
    element.dataset.closing = 'true'
    // Follow the CSS transitions, including cancellation or a zero-duration exit.
    void Promise.allSettled(element.getAnimations().map((animation) => animation.finished)).then(() => {
      if (dialog.current === element) element.close()
    })
  }

  const dialogProps = {
    ref: dialog,
    onCancel(event: SyntheticEvent<HTMLDialogElement>) {
      event.preventDefault()
      requestClose()
    },
    onClick(event: MouseEvent<HTMLDialogElement>) {
      if (event.target === event.currentTarget) requestClose()
    },
    onClose(event: SyntheticEvent<HTMLDialogElement>) {
      // Ignore queued events from a previous close followed by a reopen.
      if (!event.currentTarget.open) (afterClose.current ?? onClose)()
    },
  }
  return { dialogProps, heading, requestClose }
}
