import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ListOrdered, Plus, X } from 'lucide-react'
import { parseGtarSong } from '../utils/songParser'
import {
  listArrangementChoices, parseArrangementDirective, resolveArrangement, setArrangementDirective,
} from '../utils/songArrangement'

interface Props {
  rawContent: string
  onApply: (nextRawContent: string) => void
  onClose: () => void
}

/** #741: builds the `{meta: arrangement ...}` line from the song's own sections. Only that one line is written. */
export function ArrangementHelperDialog({ rawContent, onApply, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const choices = useMemo(() => listArrangementChoices(parseGtarSong(rawContent).lines), [rawContent])
  const existing = useMemo(() => parseArrangementDirective(rawContent), [rawContent])
  const [steps, setSteps] = useState<string[]>(() => existing ?? [])

  useEffect(() => {
    const element = dialog.current!
    if (typeof element.showModal === 'function') element.showModal()
    return () => { if (typeof element.close === 'function') element.close() }
  }, [])

  const preview = useMemo(() => setArrangementDirective(rawContent, steps), [rawContent, steps])
  const status = useMemo(() => (steps.length ? resolveArrangement(preview, parseGtarSong(preview).lines) : { status: 'none' as const }), [preview, steps.length])
  const canApply = steps.length > 0 && status.status === 'ready'

  const move = (i: number, d: -1 | 1) => setSteps(prev => {
    const j = i + d
    if (j < 0 || j >= prev.length) return prev
    const next = [...prev]
    ;[next[i], next[j]] = [next[j], next[i]]
    return next
  })

  return (
    <dialog ref={dialog} data-testid="arrangement-helper" aria-label="Arrangement helper" onClose={onClose} onCancel={onClose}
      className="m-auto w-[min(32rem,calc(100vw-1.5rem))] max-h-[85vh] rounded-2xl border border-app-border bg-app-surface text-app-heading p-0 backdrop:bg-black/50">
      <div className="p-4 space-y-3 overflow-y-auto max-h-[85vh]">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-bold"><ListOrdered className="w-4 h-4" aria-hidden="true" />Arrangement helper</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="p-1.5 rounded cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <div data-testid="arrangement-intro" className="rounded-xl border border-app-border bg-app-base/50 p-2.5 text-xs text-app-muted space-y-1.5">
          <p>
            Arrangement is the order you actually play the sections.
            In Stage view, PageUp and PageDown follow this order instead of the order written in the chart.
          </p>
          <ol className="list-decimal pl-4 space-y-0.5">
            <li>Tap the sections below in the order you play them (tap a section again to repeat it).</li>
            <li>Move or remove steps with the arrows if needed.</li>
            <li>Press Add arrangement. It writes one line like the sample below.</li>
          </ol>
          <p>Sample line saved in the song:</p>
          <code data-testid="arrangement-example" className="block font-mono text-[11px] text-app-heading break-words">{'{meta: arrangement Intro, Verse 1, Chorus, Verse 2, Chorus}'}</code>
        </div>

        {choices.length === 0 ? (
          <p data-testid="arrangement-no-sections" className="text-xs text-app-muted">This song has no section headers yet. Add tags like [Verse 1] or [Chorus] first.</p>
        ) : (
          <>
            <section>
              <h3 className="text-xs font-semibold mb-1.5">Tap a section to add it</h3>
              <div className="flex flex-wrap gap-1.5">
                {choices.map((choice, i) => (
                  <button key={`${choice.label}-${i}`} type="button" data-testid="arrangement-add" onClick={() => setSteps(prev => [...prev, choice.label])}
                    className="min-h-9 px-2.5 rounded-lg border border-app-border bg-app-base text-xs font-mono flex items-center gap-1 cursor-pointer">
                    <Plus className="w-3 h-3" aria-hidden="true" />{choice.label}
                  </button>
                ))}
              </div>
            </section>

            <section>
              <h3 className="text-xs font-semibold mb-1.5">Playing order</h3>
              {steps.length === 0 ? <p className="text-xs text-app-muted">Nothing added yet.</p> : (
                <ol data-testid="arrangement-steps" className="space-y-1">
                  {steps.map((label, i) => (
                    <li key={`${label}-${i}`} className="flex items-center gap-1.5 rounded-lg border border-app-border px-2 py-1">
                      <span className="w-6 text-center text-[11px] font-mono text-app-muted">{i + 1}</span>
                      <span className="flex-1 min-w-0 truncate text-xs font-mono">{label}</span>
                      <button type="button" aria-label={`Move ${label} up`} disabled={i === 0} onClick={() => move(i, -1)} className="p-1.5 disabled:opacity-30 cursor-pointer"><ArrowUp className="w-3.5 h-3.5" /></button>
                      <button type="button" aria-label={`Move ${label} down`} disabled={i === steps.length - 1} onClick={() => move(i, 1)} className="p-1.5 disabled:opacity-30 cursor-pointer"><ArrowDown className="w-3.5 h-3.5" /></button>
                      <button type="button" aria-label={`Remove ${label}`} onClick={() => setSteps(prev => prev.filter((_, j) => j !== i))} className="p-1.5 cursor-pointer"><X className="w-3.5 h-3.5" /></button>
                    </li>
                  ))}
                </ol>
              )}
              {status.status === 'invalid' && <p data-testid="arrangement-invalid" role="alert" className="mt-1.5 text-xs text-status-error">{status.reason}</p>}
            </section>
          </>
        )}

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          {existing !== null && (
            <button type="button" data-testid="arrangement-remove" onClick={() => { onApply(setArrangementDirective(rawContent, null)); onClose() }}
              className="min-h-9 px-3 rounded-xl border border-app-border text-xs font-semibold cursor-pointer">Remove arrangement</button>
          )}
          <button type="button" data-testid="arrangement-apply" disabled={!canApply} onClick={() => { onApply(preview); onClose() }}
            className="min-h-9 px-3 rounded-xl bg-app-action text-app-on-action text-xs font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">
            {existing !== null ? 'Update arrangement' : 'Add arrangement'}
          </button>
        </div>
      </div>
    </dialog>
  )
}
