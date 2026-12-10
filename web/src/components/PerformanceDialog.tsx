import { useEffect, useMemo, useRef, useState } from 'react'
import { X, ClipboardCheck } from 'lucide-react'
import type { ActiveSongState, WebSetlist } from '../types/gtar'
import {
  addPerformance, buildPerformanceDraft, buildPerformanceRecord, computePerformanceStats, findSameDayPerformance,
  isValidPerformanceDate, localDateString, readPerformances, voidPerformance, type PerformanceRecord,
} from '../utils/performanceHistory'
import { generateUUID } from '../utils/uuid'

interface Props {
  setlist: WebSetlist
  songs: ActiveSongState[]
  onClose: () => void
}

/** #734: Mark as Performed sheet and the history list. Nothing is recorded until Confirm is pressed. */
export function PerformanceDialog({ setlist, songs, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const draft = useMemo(() => buildPerformanceDraft(setlist, songs), [setlist, songs])
  const [view, setView] = useState<'mark' | 'history'>('mark')
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set())
  const [performedOn, setPerformedOn] = useState(() => localDateString())
  const [records, setRecords] = useState<PerformanceRecord[]>(() => readPerformances())
  // One id per opened sheet: pressing Confirm twice can only ever write the same record.
  const [recordId] = useState(() => generateUUID())
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const [voidingId, setVoidingId] = useState<string | null>(null)

  useEffect(() => {
    const element = dialog.current!
    if (typeof element.showModal === 'function') element.showModal()
    return () => { if (typeof element.close === 'function') element.close() }
  }, [])

  const dateOk = isValidPerformanceDate(performedOn)
  const sameDay = dateOk ? findSameDayPerformance(records, setlist.id, performedOn) : undefined
  const playedCount = draft.filter(e => e.resolved && !skipped.has(e.entryId)).length
  const stats = useMemo(() => computePerformanceStats(records), [records])

  const toggle = (entryId: string) => setSkipped(prev => {
    const next = new Set(prev)
    if (next.has(entryId)) next.delete(entryId); else next.add(entryId)
    return next
  })

  const confirm = () => {
    if (saved || !dateOk || playedCount === 0) return
    const record = buildPerformanceRecord({ setlist, draft, skippedEntryIds: skipped, performedOn, id: recordId })
    if (!addPerformance(record)) { setError('Could not save. Storage may be full or blocked. Nothing was recorded.'); return }
    setError('')
    setSaved(true)
    setRecords(readPerformances())
    setView('history')
  }

  const doVoid = (id: string) => {
    if (!voidPerformance(id)) { setError('Could not update this record.'); return }
    setError('')
    setVoidingId(null)
    setRecords(readPerformances())
  }

  const history = [...records].reverse()

  return (
    <dialog
      ref={dialog}
      onCancel={onClose}
      onClick={(e) => { if (e.target === dialog.current) onClose() }}
      aria-labelledby="performance-title"
      data-testid="performance-dialog"
      className="relative m-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl border border-app-border bg-app-surface text-app-heading p-0 shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm flex flex-col max-h-[90vh] animate-fade-in select-none"
    >
      <div className="px-5 py-4 border-b border-app-border flex items-center justify-between bg-app-base/70 rounded-t-2xl">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-app-action/20 border border-app-action/40 flex items-center justify-center text-app-action shrink-0">
            <ClipboardCheck className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 id="performance-title" className="text-sm sm:text-base font-bold truncate">Mark as Performed</h2>
            <p className="text-xs text-app-muted truncate">Setlist: {setlist.name}</p>
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-app-muted hover:text-app-heading hover:bg-app-base transition-colors cursor-pointer">
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div role="tablist" className="flex gap-1 px-4 pt-3">
        {(['mark', 'history'] as const).map(tab => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={view === tab}
            data-testid={`performance-tab-${tab}`}
            onClick={() => setView(tab)}
            className={`px-3 min-h-9 rounded-lg text-xs font-semibold cursor-pointer ${view === tab ? 'bg-app-action text-app-on-action' : 'bg-app-button text-app-button-text border border-app-border'}`}
          >
            {tab === 'mark' ? 'Mark' : `History (${records.filter(r => !r.voidedAt).length})`}
          </button>
        ))}
      </div>

      <div className="p-4 sm:p-5 space-y-3 overflow-y-auto flex-1 custom-scrollbar">
        {error && <p role="alert" className="text-xs text-status-error">{error}</p>}
        {view === 'mark' ? (
          <>
            <p className="text-xs text-app-muted">Pick what was really played. Nothing is recorded until you press Confirm. Uncheck songs that were skipped.</p>
            <label className="flex items-center gap-2 text-xs font-semibold">
              Date
              <input
                type="date"
                data-testid="performance-date"
                value={performedOn}
                onChange={e => setPerformedOn(e.target.value)}
                className="min-h-9 rounded-lg border border-app-border bg-app-base px-2 text-xs"
              />
            </label>
            {!dateOk && <p className="text-xs text-status-error">Choose a valid date.</p>}
            {sameDay && (
              <p role="status" data-testid="performance-same-day-warning" className="text-xs text-status-warning">
                This setlist was already marked as performed on this date. You can still add it again, or open History to void the earlier one.
              </p>
            )}
            {draft.length === 0 ? (
              <p className="text-xs text-app-muted">This setlist has no songs.</p>
            ) : (
              <ul className="space-y-1.5" data-testid="performance-entries">
                {draft.map(entry => (
                  <li key={entry.entryId}>
                    <label className={`flex items-center gap-3 p-2.5 rounded-xl border border-app-border ${entry.resolved ? 'cursor-pointer bg-app-base/50' : 'opacity-60 bg-app-base/30'}`}>
                      <input
                        type="checkbox"
                        data-testid="performance-entry-checkbox"
                        disabled={!entry.resolved}
                        checked={entry.resolved && !skipped.has(entry.entryId)}
                        onChange={() => toggle(entry.entryId)}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold truncate">{entry.position + 1}. {entry.title}</span>
                        <span className="block text-xs text-app-muted truncate">
                          {entry.resolved ? `${entry.artist || 'Unknown artist'} · Key ${entry.performanceKey ?? 'not set'}` : 'Song not in library, counted as skipped'}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <button
              type="button"
              data-testid="performance-confirm"
              disabled={saved || !dateOk || playedCount === 0}
              onClick={confirm}
              className="ui-button w-full min-h-11 rounded-xl bg-app-action text-app-on-action text-sm font-bold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              {saved ? 'Recorded' : `Confirm: ${playedCount} ${playedCount === 1 ? 'song' : 'songs'} performed`}
            </button>
          </>
        ) : (
          <>
            <p data-testid="performance-summary" className="text-xs text-app-muted">
              {stats.sessions} {stats.sessions === 1 ? 'service' : 'services'} · {stats.songsPerformed} songs performed · {stats.uniqueSongs} different songs
            </p>
            {history.length === 0 ? (
              <p className="text-xs text-app-muted">Nothing recorded yet.</p>
            ) : (
              <ul className="space-y-1.5" data-testid="performance-history">
                {history.map(record => {
                  const played = record.entries.filter(e => e.status === 'played').length
                  return (
                    <li key={record.id} className={`p-2.5 rounded-xl border border-app-border bg-app-base/50 ${record.voidedAt ? 'opacity-60' : ''}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold truncate">{record.setlistName}</span>
                          <span className="block text-xs text-app-muted">
                            {record.performedOn} · {played} of {record.entries.length} songs{record.voidedAt ? ' · Voided' : ''}
                          </span>
                        </span>
                        {!record.voidedAt && (voidingId === record.id ? (
                          <span className="flex gap-1.5 shrink-0">
                            <button type="button" data-testid="performance-void-confirm" onClick={() => doVoid(record.id)} className="px-2.5 min-h-9 rounded-lg bg-status-error text-white text-xs font-semibold cursor-pointer">Void it</button>
                            <button type="button" onClick={() => setVoidingId(null)} className="px-2.5 min-h-9 rounded-lg border border-app-border text-xs cursor-pointer">Keep</button>
                          </span>
                        ) : (
                          <button type="button" data-testid="performance-void" onClick={() => setVoidingId(record.id)} className="px-2.5 min-h-9 rounded-lg border border-app-border text-xs cursor-pointer shrink-0">Void</button>
                        ))}
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
            <p className="text-[11px] text-app-muted">Voided records stay in your backup but are not counted.</p>
          </>
        )}
      </div>
    </dialog>
  )
}
