import type { BandSyncState } from './bandSyncProtocol'

export interface BandSyncScrollOptions {
  getTopOffset?: () => number
}

// Match the effective bounds in StageView.handleAdjustSpeed (the legacy Stage control handler).
export const BAND_SYNC_SCROLL_SPEED = Object.freeze({ min: 10, max: 150 })
export function createBandSyncScroll(viewport: HTMLElement, runtime = {
  frame: (fn: FrameRequestCallback) => requestAnimationFrame(fn), cancel: (id: number) => cancelAnimationFrame(id),
}, options?: BandSyncScrollOptions) {
  let frame: number | null = null, last: number | null = null, speed = 10, max = 0, disposed = false
  const stop = () => {
    if (frame !== null) runtime.cancel(frame)
    frame = null; last = null
  }
  const step: FrameRequestCallback = now => {
    frame = null
    if (disposed) return
    if (last !== null) viewport.scrollTop = Math.min(max, viewport.scrollTop + speed * Math.min(0.1, Math.max(0, (now - last) / 1000)))
    last = now
    frame = runtime.frame(step)
  }
  return {
    apply(state: BandSyncState | null, online: boolean) {
      if (disposed) return
      const previousTime = last, wasScrolling = frame !== null
      stop()
      if (!state || !online) {
        viewport.scrollTo({ top: viewport.scrollTop, behavior: 'auto' })
        return
      }
      // One geometry read batch per STATE; no geometry traversal inside the animation loop.
      max = Math.max(0, viewport.scrollHeight - viewport.clientHeight)
      let top = Math.min(max, Math.max(0, state.scrollFraction * max))
      const topOffset = Math.max(0, options?.getTopOffset?.() ?? 0)
      let anchor: HTMLElement | null = null
      if (state.activeLineIds?.length) {
        // Repeated lyrics publish every occurrence; anchor on the one nearest the leader's scroll position, not the earliest (#674).
        const viewportTop = viewport.getBoundingClientRect().top
        let nearest = Infinity
        for (const id of state.activeLineIds) {
          const candidate = viewport.querySelector<HTMLElement>(`[data-line-index="${id}"]`)
          if (!candidate) continue
          const distance = Math.abs(candidate.getBoundingClientRect().top - viewportTop + viewport.scrollTop - top)
          if (distance < nearest) { nearest = distance; anchor = candidate }
        }
      }
      if (!anchor) anchor = viewport.querySelector<HTMLElement>(`[data-line-index="${state.lineIndex}"]`)
      if (anchor) {
        const rect = anchor.getBoundingClientRect(), viewportTop = viewport.getBoundingClientRect().top
        const anchorTop = rect.top - viewportTop + viewport.scrollTop
        const anchorBottom = rect.bottom - viewportTop + viewport.scrollTop
        const anchoredTop = Math.min(max, Math.max(0, anchorTop - topOffset))
        if (topOffset > 0 && state.activeLineIds?.length && !state.autoscroll.on) {
          const minVisibleTop = topOffset * 0.5
          const bottomMargin = Math.min(48, viewport.clientHeight * 0.1)
          if (anchorTop - top < minVisibleTop || anchorBottom - top > viewport.clientHeight - bottomMargin) top = anchoredTop
        } else if (top < anchorTop - viewport.clientHeight || top > anchorBottom + viewport.clientHeight) {
          // Different wrapping/viewport sizes can make fractions diverge by more than a screen.
          top = anchoredTop
        }
      }
      speed = Math.min(BAND_SYNC_SCROLL_SPEED.max, Math.max(BAND_SYNC_SCROLL_SPEED.min, state.autoscroll.speed))
      if (state.autoscroll.on) {
        last = wasScrolling ? previousTime : null
        viewport.scrollTo({ top, behavior: 'auto' })
        frame = runtime.frame(step)
      } else viewport.scrollTo({ top, behavior: 'smooth' })
    },
    dispose() { stop(); disposed = true; viewport.scrollTo({ top: viewport.scrollTop, behavior: 'auto' }) },
  }
}
