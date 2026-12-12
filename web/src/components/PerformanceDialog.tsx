import { useEffect, useMemo, useRef, useState } from 'react'
import { X, ClipboardCheck, Plus, Minus } from 'lucide-react'
import type { ActiveSongState, WebSetlist } from '../types/gtar'
import {
  addPerformance, buildPerformanceDraft, buildPerformanceRecord, computePerformanceStats, editPerformanceDate, findSameDayPerformance,
  isValidPerformanceDate, localDateString, purgePerformance, readPerformances, voidPerformance, type PerformanceRecord,
} from '../utils/performanceHistory'
import { generateUUID } from '../utils/uuid'

/** Owner decision (#765): History shows the 5 latest entries; a plus button shows the rest. */
export const HISTORY_COLLAPSED_COUNT = 5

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
  const [purgingId, setPurgingId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDate, setEditDate] = useState('')
  const [reviewing, setReviewing] = useState(false)
  const [showAll, setShowAll] = useState(false)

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
    setReviewing(false)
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

  const doPurge = (id: string) => {
    if (!purgePerformance(id)) { setError('Could not delete this record.'); return }
    setError('')
    setPurgingId(null)
    setRecords(readPerformances())
  }

  const startEdit = (record: PerformanceRecord) => { setEditingId(record.id); setEditDate(record.performedOn); setPurgingId(null); setVoidingId(null) }
  const saveEdit = (id: string) => {
    if (!isValidPerformanceDate(editDate)) return
    if (!editPerformanceDate(id, editDate)) { setError('Could not update this record.'); return }
    setError('')
    setEditingId(null)
    setRecords(readPerformances())
  }

  const history = [...records].reverse()
  const shownHistory = showAll ? history : history.slice(0, HISTORY_COLLAPSED_COUNT)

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
              onClick={() => setReviewing(true)}
              className="ui-button w-full min-h-11 rounded-xl bg-app-action text-app-on-action text-sm font-bold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              {saved ? 'Recorded' : `Confirm: ${playedCount} ${playedCount === 1 ? 'song' : 'songs'} performed`}
            </button>
            {reviewing && !saved && (
              <div role="alertdialog" aria-label="Check before saving" data-testid="performance-review" className="p-3 rounded-xl border border-app-action/50 bg-app-base space-y-2">
                <p className="text-sm font-semibold">Save this as performed?</p>
                <p className="text-xs text-app-muted">{setlist.name} · {performedOn} · {playedCount} of {draft.length} songs</p>
                <p className="text-xs text-app-muted">Check the date first. You can edit the date later in History.</p>
                <div className="flex gap-2">
                  <button type="button" data-testid="performance-review-save" onClick={confirm} className="flex-1 min-h-10 rounded-lg bg-app-action text-app-on-action text-xs font-bold cursor-pointer">Yes, save</button>
                  <button type="button" data-testid="performance-review-back" onClick={() => setReviewing(false)} className="flex-1 min-h-10 rounded-lg border border-app-border text-xs cursor-pointer">Go back</button>
                </div>
              </div>
            )}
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
                {shownHistory.map(record => {
                  const played = record.entries.filter(e => e.status === 'played').length
                  return (
                    <li key={record.id} className={`p-2.5 rounded-xl border border-app-border bg-app-base/50 ${record.voidedAt ? 'opacity-60' : ''}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold truncate">{record.setlistName}</span>
                          <span className="block text-xs text-app-muted">
                            {record.performedOn} · {played} of {record.entries.length} songs{record.voidedAt ? ' · Voided' : ''}
                          </span>
                          {record.revisions?.length ? (
                            <span data-testid="performance-revisions" className="block text-[11px] text-app-muted">
                              Date edited. Earlier: {record.revisions.map(r => r.performedOn).join(', ')}
                            </span>
                          ) : null}
                        </span>
                        {record.voidedAt && (purgingId === record.id ? (
                          <span className="flex gap-1.5 shrink-0">
                            <button type="button" data-testid="performance-purge-confirm" onClick={() => doPurge(record.id)} className="px-2.5 min-h-9 rounded-lg bg-status-error text-white text-xs font-semibold cursor-pointer">Delete forever</button>
                            <button type="button" onClick={() => setPurgingId(null)} className="px-2.5 min-h-9 rounded-lg border border-app-border text-xs cursor-pointer">Keep</button>
                          </span>
                        ) : (
                          <button type="button" data-testid="performance-purge" onClick={() => setPurgingId(record.id)} className="px-2.5 min-h-9 rounded-lg border border-app-border text-xs cursor-pointer shrink-0">Delete</button>
                        ))}
                        {!record.voidedAt && editingId !== record.id && (
                          <button type="button" data-testid="performance-edit" onClick={() => startEdit(record)} className="px-2.5 min-h-9 rounded-lg border border-app-border text-xs cursor-pointer shrink-0">Edit</button>
                        )}
                        {!record.voidedAt && editingId !== record.id && (voidingId === record.id ? (
                          <span className="flex gap-1.5 shrink-0">
                            <button type="button" data-testid="performance-void-confirm" onClick={() => doVoid(record.id)} className="px-2.5 min-h-9 rounded-lg bg-status-error text-white text-xs font-semibold cursor-pointer">Void it</button>
                            <button type="button" onClick={() => setVoidingId(null)} className="px-2.5 min-h-9 rounded-lg border border-app-border text-xs cursor-pointer">Keep</button>
                          </span>
                        ) : (
                          <button type="button" data-testid="performance-void" onClick={() => setVoidingId(record.id)} className="px-2.5 min-h-9 rounded-lg border border-app-border text-xs cursor-pointer shrink-0">Void</button>
                        ))}
                      </div>
                      {editingId === record.id && (
                        <div className="mt-2 flex items-center gap-2">
                          <input type="date" data-testid="performance-edit-date" value={editDate} onChange={e => setEditDate(e.target.value)} className="min-h-9 rounded-lg border border-app-border bg-app-base px-2 text-xs" />
                          <button type="button" data-testid="performance-edit-save" disabled={!isValidPerformanceDate(editDate)} onClick={() => saveEdit(record.id)} className="px-2.5 min-h-9 rounded-lg bg-app-action text-app-on-action text-xs font-semibold disabled:opacity-40 cursor-pointer">Save date</button>
                          <button type="button" onClick={() => setEditingId(null)} className="px-2.5 min-h-9 rounded-lg border border-app-border text-xs cursor-pointer">Cancel</button>
                        </div>
                      )}
                      {purgingId === record.id && <p className="mt-2 text-[11px] text-status-error">Deleting forever removes this record for good, also from backups made after this.</p>}
                    </li>
                  )
                })}
              </ul>
            )}
            {history.length > HISTORY_COLLAPSED_COUNT && (
              <button
                type="button"
                data-testid="performance-history-toggle"
                aria-expanded={showAll}
                onClick={() => setShowAll(v => !v)}
                className="w-full min-h-9 rounded-lg border border-app-border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {showAll ? <Minus className="w-3.5 h-3.5" aria-hidden="true" /> : <Plus className="w-3.5 h-3.5" aria-hidden="true" />}
                {showAll ? 'Show latest 5 only' : `Show older (${history.length - HISTORY_COLLAPSED_COUNT})`}
              </button>
            )}
            <p className="text-[11px] text-app-muted">Voided records stay in your backup but are not counted. Delete removes a voided record for good.</p>
          </>
        )}
      </div>
    </dialog>
  )
}
