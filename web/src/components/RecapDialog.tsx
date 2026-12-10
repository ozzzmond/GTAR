import { useEffect, useMemo, useRef, useState } from 'react'
import { Download, Image as ImageIcon, X } from 'lucide-react'
import type { SongReport } from '../utils/performanceReport'
import { buildRecapSlides, recapFileBase, recapPeriodLabel, RECAP_COLORS, type RecapPalette, type RecapPeriod } from '../utils/performanceRecap'
import { renderRecapPng } from '../utils/recapRender'
import { createZipBlob } from '../utils/zipBuilder'
import { downloadBlob } from '../utils/songExport'

/** Reads the current GTAR theme colors so the slides match the app. Falls back to the default recap colors. */
function readThemePalette(): RecapPalette {
  const probe = document.createElement('span')
  probe.style.display = 'none'
  document.body.appendChild(probe)
  const read = (name: string, property: 'color' | 'backgroundColor', fallback: string) => {
    probe.style.color = ''
    probe.style.backgroundColor = ''
    probe.style[property] = `var(${name}, ${fallback})`
    const value = getComputedStyle(probe)[property]
    return value && value !== 'rgba(0, 0, 0, 0)' ? value : fallback
  }
  const palette: RecapPalette = {
    background: read('--custom-stage-bg', 'backgroundColor', RECAP_COLORS.background),
    panel: read('--custom-card-song-bg', 'backgroundColor', RECAP_COLORS.panel),
    accent: read('--custom-actionColor', 'color', RECAP_COLORS.accent),
    text: read('--custom-uiPrimaryText', 'color', RECAP_COLORS.text),
    muted: read('--custom-uiMutedText', 'color', RECAP_COLORS.muted),
  }
  probe.remove()
  return palette
}

interface Props {
  report: SongReport
  period: RecapPeriod
  onClose: () => void
}

/** #738 GTAR Recap: picture slides for the chosen period, made on this device. Preview, save one, or save all as a ZIP. */
export function RecapDialog({ report, period, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const slides = useMemo(() => buildRecapSlides(report, period, readThemePalette()), [report, period])
  const [pictures, setPictures] = useState<Array<{ id: string; blob: Blob; url: string }>>([])
  const [error, setError] = useState('')

  useEffect(() => {
    const element = dialog.current!
    if (typeof element.showModal === 'function') element.showModal()
    return () => { if (typeof element.close === 'function') element.close() }
  }, [])

  useEffect(() => {
    let cancelled = false
    const urls: string[] = []
    void Promise.all(slides.map(slide => renderRecapPng(slide)))
      .then(blobs => {
        const made = blobs.map((blob, i) => { const url = URL.createObjectURL(blob); urls.push(url); return { id: slides[i].id, blob, url } })
        if (cancelled) { urls.forEach(url => URL.revokeObjectURL(url)); return }
        setPictures(made)
        setError('')
      })
      .catch(err => { if (!cancelled) setError(err instanceof Error ? err.message : 'Could not create the pictures.') })
    return () => { cancelled = true; urls.forEach(url => URL.revokeObjectURL(url)) }
  }, [slides])

  const base = recapFileBase(period)
  const saveOne = (index: number) => downloadBlob(`${base}-${index + 1}.png`, pictures[index].blob)
  const saveAll = async () => {
    const entries = await Promise.all(pictures.map(async (picture, i) => ({ name: `${base}-${i + 1}.png`, content: new Uint8Array(await picture.blob.arrayBuffer()) })))
    downloadBlob(`${base}.zip`, createZipBlob(entries))
  }

  return (
    <dialog
      ref={dialog}
      onCancel={onClose}
      onClick={(e) => { if (e.target === dialog.current) onClose() }}
      aria-labelledby="recap-title"
      data-testid="recap-dialog"
      className="relative m-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl border border-app-border bg-app-surface text-app-heading p-0 shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm flex flex-col max-h-[90vh] animate-fade-in select-none"
    >
      <div className="px-5 py-4 border-b border-app-border flex items-center justify-between bg-app-base/70 rounded-t-2xl">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-app-action/20 border border-app-action/40 flex items-center justify-center text-app-action shrink-0">
            <ImageIcon className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 id="recap-title" className="text-sm sm:text-base font-bold truncate">GTAR Recap</h2>
            <p className="text-xs text-app-muted truncate">{recapPeriodLabel(period)} · {slides.length} {slides.length === 1 ? 'slide' : 'slides'}</p>
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-app-muted hover:text-app-heading hover:bg-app-base transition-colors cursor-pointer">
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div className="p-4 sm:p-5 space-y-3 overflow-y-auto flex-1 custom-scrollbar">
        {slides.length === 0 ? (
          <p data-testid="recap-empty" className="text-xs text-app-muted">Nothing performed in this period yet, so there is nothing to make.</p>
        ) : (
          <>
            <button
              type="button"
              data-testid="recap-download-all"
              disabled={pictures.length === 0}
              onClick={() => { void saveAll().catch(() => setError('Could not create the ZIP file.')) }}
              className="ui-button w-full min-h-11 rounded-xl bg-app-action text-app-on-action text-sm font-bold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center gap-2"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              Download all slides (ZIP)
            </button>
            {error && <p role="alert" className="text-xs text-status-error">{error}</p>}
            <p className="text-xs text-app-muted">Made on this device. Nothing is uploaded.</p>
            <ul className="grid grid-cols-2 gap-3" data-testid="recap-slides">
              {slides.map((slide, i) => (
                <li key={slide.id} className="rounded-xl border border-app-border p-2 space-y-2">
                  {pictures[i] ? (
                    <img src={pictures[i].url} alt={`Recap slide ${i + 1}`} className="w-full rounded-lg" />
                  ) : (
                    <div className="w-full aspect-[4/5] rounded-lg bg-app-base animate-pulse" />
                  )}
                  <button
                    type="button"
                    data-testid={`recap-download-${i + 1}`}
                    disabled={!pictures[i]}
                    onClick={() => saveOne(i)}
                    className="ui-button w-full min-h-9 rounded-xl bg-app-button text-app-button-text text-xs font-semibold border border-app-border disabled:opacity-40 cursor-pointer"
                  >
                    Save slide {i + 1}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </dialog>
  )
}
