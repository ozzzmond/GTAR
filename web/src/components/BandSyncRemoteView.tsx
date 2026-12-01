import type { BandSyncFollower } from '../utils/bandSyncSync'
import { SongLineRenderer } from './SongLineRenderer'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Maximize2, Minimize2 } from 'lucide-react'
import { createBandSyncScroll } from '../utils/bandSyncScroll'
import { isStandalonePwa } from '../utils/stagePerformance'

export const BAND_SYNC_HEADER_AUTOHIDE_MS = 3000

/** Already-projected chart: render once, never transpose or write into the library. */
export function BandSyncRemoteView({ view }: { view: BandSyncFollower }) {
  const viewport = useRef<HTMLDivElement>(null)
  const scroll = useRef<ReturnType<typeof createBandSyncScroll> | null>(null)
  // Full screen is a view-only toggle (never stored). It covers the app so it also works where the browser
  // Fullscreen API is unavailable (iPhone Safari); where the API exists it is requested as well.
  const [immersive, setImmersive] = useState(false)
  const immersiveRef = useRef(false)
  const viewRef = useRef(view)

  const [idleHidden, setIdleHidden] = useState(false)
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const connectionNeedsAttention = !view.leaderOnline || view.revoked
  const [prevAttention, setPrevAttention] = useState(connectionNeedsAttention)
  if (prevAttention !== connectionNeedsAttention) {
    setPrevAttention(connectionNeedsAttention)
    if (immersive) setIdleHidden(false)
  }

  useEffect(() => {
    immersiveRef.current = immersive
    viewRef.current = view
  }, [immersive, view])

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      clearTimeout(hideTimerRef.current)
      hideTimerRef.current = null
    }
  }, [])

  const scheduleHide = useCallback(() => {
    clearHideTimer()
    if (!immersiveRef.current || !viewRef.current.leaderOnline || viewRef.current.revoked) return
    hideTimerRef.current = setTimeout(() => {
      hideTimerRef.current = null
      setIdleHidden(true)
    }, BAND_SYNC_HEADER_AUTOHIDE_MS)
  }, [clearHideTimer])

  const revealControls = useCallback(() => {
    setIdleHidden(false)
    scheduleHide()
  }, [scheduleHide])

  const toggle = useCallback(() => {
    const next = !immersive
    setImmersive(next)
    immersiveRef.current = next
    setIdleHidden(false)
    if (next) scheduleHide()
    else clearHideTimer()
    try {
      // Standalone PWAs already hide browser chrome; avoid redundant native requestFullscreen() that triggers Android's exit toast.
      if (next && !isStandalonePwa()) void document.documentElement.requestFullscreen?.()?.catch(() => { /* Overlay still covers the app. */ })
      else if (!next && document.fullscreenElement) void document.exitFullscreen?.()?.catch(() => { /* Already out. */ })
    } catch { /* Overlay-only mode. */ }
  }, [immersive, scheduleHide, clearHideTimer])

  useEffect(() => {
    if (!immersive) return
    const onChange = () => { if (!document.fullscreenElement) setImmersive(false) }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setImmersive(false)
      else revealControls()
    }
    document.addEventListener('fullscreenchange', onChange)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('fullscreenchange', onChange); document.removeEventListener('keydown', onKey) }
  }, [immersive, revealControls])

  useEffect(() => {
    if (!immersive || connectionNeedsAttention) {
      clearHideTimer()
      return
    }
    scheduleHide()
  }, [immersive, connectionNeedsAttention, clearHideTimer, scheduleHide])

  // Leaving the view (unmount) must not leave the browser stuck in full screen or leak timers.
  useEffect(() => () => {
    clearHideTimer()
    try { if (document.fullscreenElement) void document.exitFullscreen?.()?.catch(() => {}) } catch { /* Ignore. */ }
  }, [clearHideTimer])

  useEffect(() => {
    if (!viewport.current) return
    const controller = createBandSyncScroll(viewport.current, undefined, {
      getTopOffset: () => {
        if (!immersiveRef.current || !viewport.current) return 0
        const height = viewport.current.clientHeight
        return height > 0 ? Math.round(Math.min(120, height * 0.16)) : 0
      },
    })
    scroll.current = controller
    return () => { controller.dispose(); scroll.current = null }
  }, [])

  useEffect(() => {
    const onViewportResize = () => {
      scroll.current?.apply(viewRef.current.state, viewRef.current.leaderOnline && !viewRef.current.revoked)
    }
    window.addEventListener('resize', onViewportResize)
    window.addEventListener('orientationchange', onViewportResize)
    window.visualViewport?.addEventListener('resize', onViewportResize)
    return () => {
      window.removeEventListener('resize', onViewportResize)
      window.removeEventListener('orientationchange', onViewportResize)
      window.visualViewport?.removeEventListener('resize', onViewportResize)
    }
  }, [])

  useEffect(() => { scroll.current?.apply(view.state, view.leaderOnline && !view.revoked) }, [view.state, view.content, view.leaderOnline, view.revoked, view.sequence, immersive])
  const activeLineIds = useMemo(
    () => view.leaderOnline && !view.revoked && view.state?.activeLineIds?.length ? new Set(view.state.activeLineIds) : undefined,
    [view.leaderOnline, view.revoked, view.state]
  )
  const Icon = immersive ? Minimize2 : Maximize2
  const effectiveControlsVisible = !immersive || !idleHidden || connectionNeedsAttention
  // A pinned header (leader offline or session revoked) stays visible, so it must take layout space; the transient one overlays (#674).
  const headerPinned = immersive && connectionNeedsAttention
  const statusText = view.revoked ? 'Leader offline · Session ended' : view.leaderOnline ? 'Following leader · Read only' : 'Leader offline'

  const headerBlock = (
    <div
      data-testid="band-sync-header"
      className={immersive
        ? `${headerPinned ? 'relative shrink-0' : 'absolute top-0 left-0 right-0'} z-20 px-3 pb-3 bg-app-surface/95 backdrop-blur-md border-b border-app-border shadow-lg`
        : undefined}
      style={immersive ? {
        paddingTop: 'max(0.75rem, env(safe-area-inset-top, 0px))',
        paddingLeft: 'max(0.75rem, env(safe-area-inset-left, 0px))',
        paddingRight: 'max(0.75rem, env(safe-area-inset-right, 0px))',
      } : undefined}
      onClick={immersive ? (e) => { e.stopPropagation(); revealControls() } : undefined}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p role="status" className={`text-sm ${connectionNeedsAttention ? 'text-status-warning font-semibold' : 'text-app-muted'}`}>{statusText}</p>
          <h1 className={immersive ? 'text-lg font-bold text-app-heading truncate' : 'text-2xl font-bold text-app-heading'}>{view.state?.displayTitle ?? 'Waiting for song'}</h1>
        </div>
        <button type="button" onClick={(e) => { e.stopPropagation(); toggle() }} aria-pressed={immersive} aria-label={immersive ? 'Exit full screen' : 'Full screen'}
          className="shrink-0 inline-flex items-center gap-2 min-h-11 px-3 py-2 rounded-xl border border-app-border bg-app-base text-xs font-bold cursor-pointer">
          <Icon className="w-4 h-4" aria-hidden="true" />{immersive ? 'Exit full screen' : 'Full screen'}
        </button>
      </div>
      <p className={immersive ? 'mt-1 text-sm text-app-muted' : 'mb-2'}>Key: {view.state?.effectiveKey || '—'}{!!view.state?.setlist.count && <> · Song {view.state.setlist.index + 1} of {view.state.setlist.count}</>}</p>
    </div>
  )

  // The same elements stay mounted when the mode changes, so the scroll controller keeps its viewport.
  return <section aria-label="Band Sync read-only view"
    data-immersive={immersive ? 'true' : 'false'}
    data-controls-visible={String(effectiveControlsVisible)}
    onClick={immersive ? revealControls : undefined}
    style={immersive ? {
      paddingLeft: 'max(0.75rem, env(safe-area-inset-left, 0px))',
      paddingRight: 'max(0.75rem, env(safe-area-inset-right, 0px))',
    } : undefined}
    className={immersive ? 'fixed inset-0 z-[100] flex flex-col overflow-hidden bg-app-surface text-app-text' : 'p-4 sm:p-6 bg-app-surface text-app-text rounded-xl border border-app-border'}>
    {effectiveControlsVisible && headerBlock}
    <div ref={viewport} data-testid="band-sync-viewport"
      style={immersive ? {
        paddingTop: headerPinned ? '0.75rem' : 'calc(max(0.75rem, env(safe-area-inset-top, 0px)) + 0.75rem)',
        paddingBottom: 'calc(max(0.75rem, env(safe-area-inset-bottom, 0px)) + 1rem)',
      } : undefined}
      className={immersive ? 'flex-1 min-h-0 overflow-y-auto' : 'max-h-[70vh] overflow-y-auto'}>
      {view.content ? <SongLineRenderer lines={view.content.snapshot.lines} fontSizePx={24} fontFamily="sans" notation={view.content.snapshot.mode.notation} referenceKey={view.state?.effectiveKey} activeLineIds={activeLineIds} readOnly /> : <p>Waiting for chart</p>}
    </div>
  </section>
}
