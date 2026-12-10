import { useEffect, useState } from 'react'
import { uiPixel } from './view'

function watch(onChange: () => void): () => void {
  let query: MediaQueryList | null = null
  const listen = (): void => {
    query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
    query.addEventListener('change', changed, { once: true })
  }
  const changed = (): void => {
    onChange()
    listen()
  }
  listen()
  return () => query?.removeEventListener('change', changed)
}

/** The display's scaling (1 at 100%, 1.5 at 150%, …), kept up to date as the window moves between screens. */
export function useDevicePixelRatio(): number {
  const [dpr, setDpr] = useState(() => window.devicePixelRatio || 1)
  useEffect(() => watch(() => setDpr(window.devicePixelRatio || 1)), [])
  return dpr
}

/**
 * Sets the CSS variable --u, the size of one panel pixel. Every measurement in styles.css is a
 * multiple of it, so the panels and their pixel font always land on whole screen pixels.
 */
export function keepUiPixelCurrent(): void {
  const apply = (): void => document.documentElement.style.setProperty('--u', `${uiPixel(window.devicePixelRatio || 1)}px`)
  apply()
  watch(apply)
}
