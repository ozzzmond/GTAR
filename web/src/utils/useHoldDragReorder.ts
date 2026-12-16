import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import { dropIndexFromMidpoints } from './setlistSongs'

const HOLD_MS = 350
const MOVE_CANCEL_PX = 8
const EDGE_PX = 64
const SCROLL_STEP = 14

interface DragState {
  from: number
  to: number
  dy: number
  height: number
}

interface Options {
  count: number
  onReorder: (from: number, to: number) => void
  enabled?: boolean
}

function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let node = el?.parentElement ?? null; node; node = node.parentElement) {
    const overflowY = getComputedStyle(node).overflowY
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node
  }
  return null
}

/** Press-and-hold then drag to reorder a list of rows. Buttons, links and inputs inside a row never start a drag. */
export function useHoldDragReorder({ count, onReorder, enabled = true }: Options) {
  const rows = useRef<Array<HTMLElement | null>>([])
  const [drag, setDrag] = useState<DragState | null>(null)
  const cleanup = useRef<(() => void) | null>(null)
  const justDragged = useRef(false)

  useEffect(() => () => cleanup.current?.(), [])

  const setRowRef = useCallback((index: number) => (el: HTMLElement | null) => { rows.current[index] = el }, [])

  const onPointerDown = useCallback((index: number, e: ReactPointerEvent<HTMLElement>) => {
    if (!enabled || count < 2 || (e.pointerType === 'mouse' && e.button !== 0)) return
    if ((e.target as HTMLElement).closest('button, a, input, select, textarea')) return
    const row = rows.current[index]
    if (!row) return
    cleanup.current?.()

    const pointerId = e.pointerId
    const startX = e.clientX
    const startY = e.clientY
    let lastY = startY
    let active = false
    let scrollRaf = 0
    let scrollEl: HTMLElement | null = null
    let scrollStart = 0
    let mids: number[] = []
    let height = 0
    let to = index

    const measure = () => {
      mids = rows.current.slice(0, count).map(el => {
        if (!el) return 0
        const r = el.getBoundingClientRect()
        return r.top + r.height / 2
      })
      height = row.getBoundingClientRect().height
    }
    const update = () => {
      const scrolled = scrollEl ? scrollEl.scrollTop - scrollStart : 0
      to = dropIndexFromMidpoints(mids, index, lastY + scrolled)
      setDrag({ from: index, to, dy: lastY - startY + scrolled, height })
    }
    const blockTouchScroll = (ev: TouchEvent) => { if (active && ev.cancelable) ev.preventDefault() }
    const blockContextMenu = (ev: Event) => { if (active) ev.preventDefault() }
    const tick = () => {
      if (!active) return
      if (scrollEl) {
        const rect = scrollEl.getBoundingClientRect()
        const step = lastY < rect.top + EDGE_PX ? -SCROLL_STEP : lastY > rect.bottom - EDGE_PX ? SCROLL_STEP : 0
        if (step) {
          // Row midpoints were measured at scrollStart, so keep them stable and shift the pointer instead.
          scrollEl.scrollTop += step
          update()
        }
      }
      scrollRaf = requestAnimationFrame(tick)
    }
    const finish = (commit: boolean) => {
      window.clearTimeout(timer)
      cancelAnimationFrame(scrollRaf)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('touchmove', blockTouchScroll)
      document.removeEventListener('contextmenu', blockContextMenu)
      cleanup.current = null
      if (active) {
        justDragged.current = true
        window.setTimeout(() => { justDragged.current = false }, 120)
        setDrag(null)
        if (commit && to !== index) onReorder(index, to)
      }
      active = false
    }
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      lastY = ev.clientY
      if (!active) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > MOVE_CANCEL_PX) finish(false)
        return
      }
      update()
    }
    const onUp = (ev: PointerEvent) => { if (ev.pointerId === pointerId) finish(true) }
    const onCancel = (ev: PointerEvent) => { if (ev.pointerId === pointerId) finish(false) }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && active) { ev.stopPropagation(); finish(false) }
    }
    const timer = window.setTimeout(() => {
      active = true
      scrollEl = scrollParent(row)
      scrollStart = scrollEl?.scrollTop ?? 0
      measure()
      try { row.setPointerCapture(pointerId) } catch { /* pointer may already be gone */ }
      if (typeof navigator.vibrate === 'function') navigator.vibrate(15)
      update()
      scrollRaf = requestAnimationFrame(tick)
    }, HOLD_MS)

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('touchmove', blockTouchScroll, { passive: false })
    document.addEventListener('contextmenu', blockContextMenu)
    cleanup.current = () => finish(false)
  }, [count, enabled, onReorder])

  const rowStyle = (index: number): CSSProperties | undefined => {
    if (!drag) return undefined
    if (index === drag.from) {
      return { transform: `translateY(${drag.dy}px) scale(1.02)`, zIndex: 20, position: 'relative', transition: 'none', boxShadow: '0 10px 28px rgba(0,0,0,0.45)', touchAction: 'none', userSelect: 'none' }
    }
    const shift = drag.height + 8
    let y = 0
    if (drag.from < drag.to && index > drag.from && index <= drag.to) y = -shift
    if (drag.from > drag.to && index >= drag.to && index < drag.from) y = shift
    return { transform: y ? `translateY(${y}px)` : undefined, transition: 'transform 150ms ease', userSelect: 'none' }
  }

  return {
    draggingIndex: drag?.from ?? null,
    setRowRef,
    onPointerDown,
    rowStyle,
    /** True just after a drag ends, so the row's click-to-open must be ignored. */
    wasJustDragged: () => justDragged.current,
  }
}
