import { useEffect, useMemo, useRef, useState } from 'react'
import { BarChart3, X } from 'lucide-react'
import type { ActiveSongState, WebSetlist } from '../types/gtar'
import { readPerformances } from '../utils/performanceHistory'
import { buildSongReport } from '../utils/performanceReport'

interface Props {
  setlists: WebSetlist[]
  songs: ActiveSongState[]
  onClose: () => void
  returnFocusRef?: React.RefObject<HTMLElement | null>
}

/** #734: Song report. Which songs were in setlists and how many times each was performed. Read-only. */
export function PerformanceReportDialog({ setlists, songs, onClose, returnFocusRef }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [records] = useState(() => readPerformances())
  const [year, setYear] = useState<number | undefined>(undefined)
  const report = useMemo(() => buildSongReport(records, setlists, songs, year), [records, setlists, songs, year])

  useEffect(() => {
    const element = dialog.current!
    if (typeof element.showModal === 'function') element.showModal()
    const focusTarget = returnFocusRef?.current
    return () => { if (typeof element.close === 'function') element.close(); focusTarget?.focus() }
  }, [returnFocusRef])

  const performed = report.rows.filter(r => r.count > 0)
  const notYet = report.rows.filter(r => r.count === 0)

  return (
    <dialog
      ref={dialog}
      onCancel={onClose}
      onClick={(e) => { if (e.target === dialog.current) onClose() }}
      aria-labelledby="song-report-title"
      data-testid="song-report-dialog"
      className="relative m-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl border border-app-border bg-app-surface text-app-heading p-0 shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm flex flex-col max-h-[90vh] animate-fade-in select-none"
    >
      <div className="px-5 py-4 border-b border-app-border flex items-center justify-between bg-app-base/70 rounded-t-2xl">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-app-action/20 border border-app-action/40 flex items-center justify-center text-app-action shrink-0">
            <BarChart3 className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 id="song-report-title" className="text-sm sm:text-base font-bold truncate">Song Report</h2>
            <p className="text-xs text-app-muted truncate">Songs performed and how many times</p>
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-app-muted hover:text-app-heading hover:bg-app-base transition-colors cursor-pointer">
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div className="p-4 sm:p-5 space-y-3 overflow-y-auto flex-1 custom-scrollbar">
        <label className="flex items-center gap-2 text-xs font-semibold">
          Period
          <select
            data-testid="song-report-year"
            value={year ?? ''}
            onChange={e => setYear(e.target.value ? Number(e.target.value) : undefined)}
            className="min-h-9 rounded-lg border border-app-border bg-app-base px-2 text-xs"
          >
            <option value="">All time</option>
            {report.years.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
        <p data-testid="song-report-summary" className="text-xs text-app-muted">
          {report.sessions} {report.sessions === 1 ? 'service' : 'services'} · {report.songsPerformed} songs performed · {performed.length} different songs
        </p>

        {performed.length === 0 ? (
          <p className="text-xs text-app-muted">Nothing performed in this period yet. Open a setlist and use Mark as Performed.</p>
        ) : (
          <ul className="space-y-1.5" data-testid="song-report-performed">
            {performed.map((row, i) => (
              <li key={row.key} className="p-2.5 rounded-xl border border-app-border bg-app-base/50 flex items-center gap-3">
                <span className="w-6 shrink-0 text-center text-xs font-mono font-bold text-app-muted">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold truncate">{row.title}</span>
                  <span className="block text-xs text-app-muted truncate">
                    {row.artist || 'Unknown artist'} · last {row.lastPerformedOn}
                  </span>
                  {row.setlists.length > 0 && <span className="block text-[11px] text-app-muted truncate">In: {row.setlists.join(', ')}</span>}
                </span>
                <span data-testid="song-report-count" className="shrink-0 text-xs font-bold px-2 py-1 rounded-full bg-app-base border border-app-border text-app-accent">
                  {row.count}×
                </span>
              </li>
            ))}
          </ul>
        )}

        {notYet.length > 0 && (
          <section>
            <h3 className="text-xs font-semibold mt-2 mb-1.5">In setlists, not performed yet ({notYet.length})</h3>
            <ul className="space-y-1" data-testid="song-report-not-yet">
              {notYet.map(row => (
                <li key={row.key} className="px-2.5 py-1.5 rounded-lg border border-app-border/60 text-xs flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate">{row.title}{row.artist ? ` · ${row.artist}` : ''}</span>
                  <span className="shrink-0 text-app-muted truncate max-w-[40%]">{row.setlists.join(', ')}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </dialog>
  )
}
