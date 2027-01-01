import { useLayoutEffect, useRef, type MouseEvent, type SyntheticEvent } from 'react'
import { prefersReducedMotion } from '../lib/motion'
import { trackSheetViewport } from './sheetViewport'

// Covers --duration-sheet-exit (170ms) with margin so a stalled mobile transition cannot wedge the sheet.
const CLOSE_FALLBACK_MS = 500

export function useSheet(onClose: () => void) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const afterClose = useRef<(() => void) | undefined>(undefined)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    // Focusing a field instead would open the keyboard before anything is chosen.
    heading.current?.focus({ preventScroll: true })
    const stopTracking = trackSheetViewport(element)
    return () => {
      clearTimeout(closeTimer.current)
      closeTimer.current = undefined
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
    // Follow the CSS transitions, with a bounded fallback in case the browser drops the finish event.
    const animations = Promise.allSettled(
      (element.getAnimations?.() ?? []).map((animation) => animation.finished),
    )
    const fallback = new Promise<void>((resolve) => {
      closeTimer.current = setTimeout(resolve, CLOSE_FALLBACK_MS)
    })
    void Promise.race([animations, fallback]).then(() => {
      clearTimeout(closeTimer.current)
      closeTimer.current = undefined
      if (dialog.current === element && element.open) element.close()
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
      clearTimeout(closeTimer.current)
      closeTimer.current = undefined
      // Ignore queued events from a previous close followed by a reopen.
      if (!event.currentTarget.open) {
        delete event.currentTarget.dataset.closing
        ;(afterClose.current ?? onClose)()
      }
    },
  }
  return { dialogProps, heading, requestClose }
}
