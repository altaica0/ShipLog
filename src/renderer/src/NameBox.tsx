import { useCallback, useRef, useState } from 'react'

/** How long after opening the name box ignores accidental dismissals. */
const FRESH_MS = 500

export function useNameBox<T>() {
  const [box, setBox] = useState<T | null>(null)
  const openedAt = useRef(0)
  const open = useCallback((value: T) => {
    openedAt.current = performance.now()
    setBox(value)
  }, [])
  const close = useCallback(() => setBox(null), [])
  const isFresh = useCallback(() => performance.now() - openedAt.current < FRESH_MS, [])
  const dismiss = useCallback(() => {
    if (performance.now() - openedAt.current >= FRESH_MS) setBox(null)
  }, [])
  return { box, open, close, dismiss, isFresh }
}

interface Props {
  left: number
  top: number
  placeholder: string
  hint?: string
  isFresh: () => boolean
  onSubmit: (name: string) => void
  onCancel: () => void
}

export default function NameBox({ left, top, placeholder, hint, isFresh, onSubmit, onCancel }: Props) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <div
      className="draft"
      style={{ left, top }}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <input
        ref={input}
        autoFocus
        placeholder={placeholder}
        aria-label={placeholder}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            const name = e.currentTarget.value.trim()
            if (name) onSubmit(name)
            else onCancel()
          } else if (e.key === 'Escape') {
            onCancel()
          }
          e.stopPropagation()
        }}
        onBlur={() => {
          if (isFresh()) requestAnimationFrame(() => input.current?.focus())
          else onCancel()
        }}
      />
      <div className="draft-hint">{hint ?? 'Enter to drop buoy · Esc to cancel'}</div>
    </div>
  )
}
