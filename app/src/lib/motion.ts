import { useGSAP } from '@gsap/react'
import gsap from 'gsap'

gsap.registerPlugin(useGSAP)

export { gsap, useGSAP }

/** Shared motion defaults tuned to stay crisp and under 300ms for interactive UI. */
export const MOTION = {
  easeOut: 'power3.out',
  easeInOut: 'power2.inOut',
} as const

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
