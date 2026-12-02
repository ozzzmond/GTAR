import React from 'react'
import { AppModalSection } from '../../components/AppModal'
import { comparePresentation } from '../../utils/presentationCheck'
import type { CheckResult } from '../../utils/presentationCheck'
import type { FollowSetlist } from '../../utils/setlistAutoFollow'
import type { ExtensionHost } from './ExtensionHost'

interface PresentationCheckPanelProps {
  host: ExtensionHost
  /** Active setlist only (the same projection Auto Follow uses); null when no setlist is active. */
  setlist: FollowSetlist | null
  /** Song open in the app, used as the default pick. */
  currentSongId?: string | number
  /** Extension is On, so a read can reach ProPresenter. */
  connected: boolean
}

type CheckState =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'none' }
  | { kind: 'done'; result: CheckResult; title: string }

const problemText = (problem: CheckResult['problems'][number]): string => {
  if (problem.kind === 'count') return `Section count differs: chart has ${problem.chart}, ProPresenter has ${problem.slides}.`
  if (problem.kind === 'disabled') return 'A slide is disabled in ProPresenter, so section matching is turned off.'
  return `Position ${problem.position}: chart says "${problem.chart}", ProPresenter says "${problem.group}".`
}

const lyricText = (row: CheckResult['rows'][number]): string => {
  if (row.lyrics === null) return '—'
  if (row.lyrics === 'ok') return 'Match'
  if (row.lyrics === 'blank') return 'Match (no lyrics)'
  if (row.lyrics === 'no-target') return 'Repeat has no earlier section to point to'
  const d = row.diff
  return d ? `Differs at word ${d.word}: chart "${d.chart || '(end)'}" vs slide "${d.slide || '(end)'}"` : 'Differs'
}

/** On-demand chart vs ProPresenter check. One manual read, nothing stored; lyrics only appear on screen. */
export function PresentationCheckPanel({ host, setlist, currentSongId, connected }: PresentationCheckPanelProps) {
  const entries = setlist?.entries ?? []
  const initial = entries.find(entry => entry.songId === currentSongId)?.entryId ?? entries[0]?.entryId ?? ''
  const [entryId, setEntryId] = React.useState(initial)
  const [state, setState] = React.useState<CheckState>({ kind: 'idle' })
  const controller = React.useRef<AbortController | null>(null)
  React.useEffect(() => () => controller.current?.abort(), [])

  const entry = entries.find(item => item.entryId === entryId) ?? entries[0]
  const run = async () => {
    if (!entry) return
    controller.current?.abort()
    const ctl = new AbortController()
    controller.current = ctl
    setState({ kind: 'busy' })
    const data = await host.requestPresentationCheck(ctl.signal)
    if (ctl.signal.aborted) return
    if (!data) { setState({ kind: 'none' }); return }
    setState({ kind: 'done', result: comparePresentation(entry.chart, data, entry.title), title: data.title })
  }

  return (
    <AppModalSection title="Setup check">
      {!setlist ? (
        <p className="text-xs text-app-muted" data-testid="pp-check-no-setlist">Open an active setlist to check a song against ProPresenter.</p>
      ) : (
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-app-heading">
            Song
            <select
              aria-label="Song to check"
              value={entry?.entryId ?? ''}
              onChange={event => { setEntryId(event.target.value); setState({ kind: 'idle' }) }}
              className="w-full min-h-10 mt-1 bg-app-base border border-app-border rounded-xl px-3 py-1.5 text-sm font-normal text-app-heading"
            >
              {entries.map(item => <option key={item.entryId} value={item.entryId}>{item.index + 1}. {item.title}</option>)}
            </select>
          </label>
          <button
            type="button"
            data-testid="pp-check-run"
            disabled={!connected || state.kind === 'busy' || !entry}
            onClick={() => { void run() }}
            className="min-h-10 px-3 rounded-xl border border-app-border bg-app-base hover:bg-app-surface text-app-heading text-xs font-semibold cursor-pointer disabled:opacity-40"
          >
            {state.kind === 'busy' ? 'Checking…' : 'Check'}
          </button>
          {!connected && <p className="text-xs text-app-muted">Turn the extension on and connect to ProPresenter to run the check.</p>}
          {state.kind === 'none' && (
            <p role="status" className="text-xs text-app-muted" data-testid="pp-check-none">No presentation could be read from ProPresenter. Open the song there and try again.</p>
          )}
          {state.kind === 'done' && (
            <div className="space-y-2" data-testid="pp-check-result">
              <p role="status" data-testid="pp-check-verdict" className={`text-sm font-bold ${state.result.willApply ? 'text-emerald-400' : 'text-status-error'}`}>
                {state.result.willApply ? 'Auto Follow will use sections for this song.' : 'Auto Follow will not use sections for this song.'}
              </p>
              {state.result.problems.length > 0 && (
                <ul className="list-disc pl-4 text-xs text-app-heading space-y-0.5">
                  {state.result.problems.map((problem, at) => <li key={at}>{problemText(problem)}</li>)}
                </ul>
              )}
              {state.result.titleMismatch && (
                <p role="alert" data-testid="pp-check-title" className="text-xs text-amber-400">The open presentation is named "{state.title}", which differs from the song title.</p>
              )}
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="text-app-muted">
                      <th className="pr-2 py-1">#</th><th className="pr-2">Chart</th><th className="pr-2">ProPresenter</th><th className="pr-2">Start</th><th className="pr-2">Name</th><th>Lyrics</th>
                    </tr>
                  </thead>
                  <tbody className="text-app-heading">
                    {state.result.rows.map(row => (
                      <tr key={row.position} className="border-t border-app-border align-top">
                        <td className="pr-2 py-1">{row.position}</td>
                        <td className="pr-2">{row.chartTitle || '—'}</td>
                        <td className="pr-2">{row.groupName ?? '—'}</td>
                        <td className="pr-2">{row.startIndex ?? '—'}</td>
                        <td className="pr-2">{row.chartTitle && row.groupName !== null ? (row.nameOk ? 'Match' : 'Differs') : '—'}</td>
                        <td>{lyricText(row)}{row.repeatHasOwnLyrics ? ' (repeat has its own lyrics in chart; they are ignored)' : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </AppModalSection>
  )
}
