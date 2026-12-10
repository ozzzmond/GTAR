import { useEffect, useMemo, useRef, useState } from 'react'
import { BarChart3, Download, Image as ImageIcon, Minus, Plus, X } from 'lucide-react'
import { readPerformances } from '../utils/performanceHistory'
import { buildSongReport, type SongReportRow } from '../utils/performanceReport'
import { performanceCsvFileName, performancesToCsv } from '../utils/performanceCsv'
import { downloadBlob } from '../utils/songExport'
import { recapPeriodLabel } from '../utils/performanceRecap'
import { RecapDialog } from './RecapDialog'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

interface Props {
  onClose: () => void
  returnFocusRef?: React.RefObject<HTMLElement | null>
}

/** #734: Song report and recap. What was performed, by year and month, with highlights. Read-only; performed songs only. */
export function PerformanceReportDialog({ onClose, returnFocusRef }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [records] = useState(() => readPerformances())
  const years = useMemo(() => buildSongReport(records).years, [records])
  const [year, setYear] = useState<number | undefined>(() => years[0])
  // 'all' = whole year, 'q1'..'q4' = a quarter, 'm1'..'m12' = one month
  const [part, setPart] = useState('all')
  const month = part.startsWith('m') ? Number(part.slice(1)) : undefined
  const quarter = part.startsWith('q') ? Number(part.slice(1)) : undefined
  const [showRecap, setShowRecap] = useState(false)
  // #742: details stay collapsed until the user taps +
  const [openMonths, setOpenMonths] = useState<ReadonlySet<number>>(() => new Set())
  const [showPerformed, setShowPerformed] = useState(false)
  const toggleMonth = (m: number) => setOpenMonths(prev => { const next = new Set(prev); if (!next.delete(m)) next.add(m); return next })
  const report = useMemo(() => buildSongReport(records, year, month, quarter), [records, year, month, quarter])
  const { highlights } = report

  useEffect(() => {
    const element = dialog.current!
    if (typeof element.showModal === 'function') element.showModal()
    const focusTarget = returnFocusRef?.current
    return () => { if (typeof element.close === 'function') element.close(); focusTarget?.focus() }
  }, [returnFocusRef])

  const periodLabel = year === undefined ? 'All time' : recapPeriodLabel({ year, month, quarter })
  const songLine = (row: SongReportRow, i: number) => (
    <li key={row.key} className="p-2.5 rounded-xl border border-app-border bg-app-base/50 flex items-center gap-3">
      <span className="w-6 shrink-0 text-center text-xs font-mono font-bold text-app-muted">{i + 1}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold truncate">{row.title}</span>
        <span className="block text-xs text-app-muted truncate">{row.artist || 'Unknown artist'} · last {row.lastPerformedOn}</span>
      </span>
      <span data-testid="song-report-count" className="shrink-0 text-xs font-bold px-2 py-1 rounded-full bg-app-base border border-app-border text-app-accent">{row.count}×</span>
    </li>
  )
  const stat = (label: string, value: string) => (
    <div className="rounded-xl border border-app-border bg-app-base/50 p-2.5 min-w-0">
      <div className="text-[11px] text-app-muted">{label}</div>
      <div className="text-sm font-bold truncate">{value}</div>
    </div>
  )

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
            <p className="text-xs text-app-muted truncate">{periodLabel}</p>
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-app-muted hover:text-app-heading hover:bg-app-base transition-colors cursor-pointer">
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div className="p-4 sm:p-5 space-y-3 overflow-y-auto flex-1 custom-scrollbar">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs font-semibold">
            Year
            <select
              data-testid="song-report-year"
              value={year ?? ''}
              onChange={e => { setYear(e.target.value ? Number(e.target.value) : undefined); setPart('all') }}
              className="min-h-9 rounded-lg border border-app-border bg-app-base px-2 text-xs"
            >
              <option value="">All time</option>
              {years.map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 text-xs font-semibold">
            Period
            <select
              data-testid="song-report-period"
              value={part}
              disabled={year === undefined}
              onChange={e => setPart(e.target.value)}
              className="min-h-9 rounded-lg border border-app-border bg-app-base px-2 text-xs disabled:opacity-50"
            >
              <option value="all">Whole year</option>
              <optgroup label="Quarter">
                {[1, 2, 3, 4].map(q => <option key={q} value={`q${q}`}>Q{q}</option>)}
              </optgroup>
              <optgroup label="Month">
                {MONTHS.map((name, i) => <option key={name} value={`m${i + 1}`}>{name}</option>)}
              </optgroup>
            </select>
          </label>
          <button
            type="button"
            data-testid="song-report-export-csv"
            disabled={report.rows.length === 0}
            onClick={() => downloadBlob(performanceCsvFileName(year, month, quarter), new Blob([performancesToCsv(records, year, month, quarter)], { type: 'text/csv;charset=utf-8' }))}
            className="ui-button min-h-9 px-3 rounded-xl bg-app-button hover:brightness-110 text-app-button-text text-xs font-semibold border border-app-border flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export CSV
          </button>
          <button
            type="button"
            data-testid="song-report-recap"
            disabled={report.rows.length === 0 || year === undefined}
            onClick={() => setShowRecap(true)}
            className="ui-button min-h-9 px-3 rounded-xl bg-app-action hover:brightness-110 text-app-on-action text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
            Create Recap
          </button>
        </div>

        {report.rows.length === 0 ? (
          <p data-testid="song-report-empty" className="text-xs text-app-muted">Nothing performed in this period yet. Open a setlist and use Mark as Performed.</p>
        ) : (
          <>
            <div data-testid="song-report-highlights" className="grid grid-cols-2 gap-2">
              {stat('Services', String(report.sessions))}
              {stat('Songs performed', String(report.songsPerformed))}
              {stat('Different songs', String(report.rows.length))}
              {stat('Favorite key', highlights.favoriteKey ?? 'Not set')}
              {highlights.mostActiveMonth !== null && stat('Most active month', MONTHS[highlights.mostActiveMonth - 1])}
              {stat(highlights.topSongs.length > 1 ? 'Top songs' : 'Song of the period', highlights.topSongs.map(s => s.title).join(', ') + ` (${highlights.topSongs[0].count}×)`)}
              {highlights.newSongs.length > 0 && stat('New songs', String(highlights.newSongs.length))}
            </div>

            {report.months.length > 0 && (
              <section data-testid="song-report-months" className="space-y-2">
                <h3 className="text-xs font-semibold">Month by month</h3>
                {report.months.map(m => {
                  const open = openMonths.has(m.month)
                  const Icon = open ? Minus : Plus
                  return (
                    <div key={m.month} className="rounded-xl border border-app-border">
                      <button
                        type="button"
                        data-testid={`song-report-month-toggle-${m.month}`}
                        aria-expanded={open}
                        onClick={() => toggleMonth(m.month)}
                        className="w-full min-h-11 p-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-left cursor-pointer"
                      >
                        <span className="flex items-center gap-2"><Icon className="w-3.5 h-3.5" aria-hidden="true" />{MONTHS[m.month - 1]}</span>
                        <span className="text-app-muted font-normal">{m.sessions} {m.sessions === 1 ? 'service' : 'services'} · {m.songsPerformed} songs</span>
                      </button>
                      {open && <p className="px-2.5 pb-2.5 text-xs text-app-text break-words">{m.songs.map(s => `${s.title}${s.count > 1 ? ` (${s.count}×)` : ''}`).join(', ')}</p>}
                    </div>
                  )
                })}
              </section>
            )}

            <section>
              <button
                type="button"
                data-testid="song-report-performed-toggle"
                aria-expanded={showPerformed}
                onClick={() => setShowPerformed(v => !v)}
                className="w-full min-h-11 flex items-center gap-2 text-xs font-semibold text-left cursor-pointer"
              >
                {showPerformed ? <Minus className="w-3.5 h-3.5" aria-hidden="true" /> : <Plus className="w-3.5 h-3.5" aria-hidden="true" />}
                {month === undefined && year !== undefined ? `Most performed in ${periodLabel}` : 'Songs performed'}
              </button>
              {showPerformed && (
                <ul className="space-y-1.5" data-testid="song-report-performed">
                  {report.rows.map(songLine)}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
      {showRecap && year !== undefined && <RecapDialog report={report} period={{ year, month, quarter }} onClose={() => setShowRecap(false)} />}
    </dialog>
  )
}
