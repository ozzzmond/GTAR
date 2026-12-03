import React, { useEffect, useMemo, useState } from 'react'
import { Copy, Link2, RefreshCw, Share2 } from 'lucide-react'
import { AppModalSection } from './AppModal'
import { dangerButton, formatDate, outlinedButton, primaryButton, secondaryButton, tone } from './backupCenterUi'
import { readPersistedLibrary } from '../utils/syncJournal'
import { sanitizeSetlistForShare, type SharedSetlistPayload } from '../utils/sharedSetlist'
import {
  forgetFollowedShare, openSharedSetlistPreview, readFollowedShares, readPublishedShares, saveFollowedShare, savePublishedShare,
  type FollowedShare,
} from '../utils/cloudSharing'
import type { ActiveSongState, WebSetlist } from '../types/gtar'
import type { SetlistChanges, ShareKeys, ShareMeta } from '../utils/cloudStorage/shares'

/** Share code loads only when this section is used (the dialog itself loads only with the switch on). */
const loadShares = async () => {
  const shares = await import('../utils/cloudStorage/shares')
  return { ...shares, api: shares.createShareApi() }
}

const ERRORS: Record<string, string> = {
  NETWORK: 'Could not reach the cloud. Check your connection and try again.',
  DISABLED: 'Cloud sharing is not set up on this server yet.',
  REVOKED: 'This link was turned off by the person who shared it.',
  NOT_FOUND: 'Nothing is published under this link.',
  DENIED: 'The cloud refused this request.',
  TOO_LARGE_OR_EMPTY: 'This setlist is too large to share through the cloud (5 MB).',
  INTEGRITY_CHECK_FAILED: 'The shared setlist could not be opened. It may be damaged. Nothing was changed.',
  INVALID_SHARE: 'The shared setlist is not valid. Nothing was changed.',
  TOO_MANY_REVOKED: 'This setlist has had too many links turned off.',
}
const message = (error: unknown) => {
  const code = error instanceof Error ? ((error as { code?: string }).code ?? error.message) : String(error)
  return ERRORS[code] ?? `Cloud sharing failed (${code}).`
}

type Feedback = { type: 'success' | 'error' | 'info'; text: string } | null
interface Current { setlistId: string; generation: number; keys: ShareKeys; meta: ShareMeta | null; link: string }
interface Update { share: FollowedShare; latest: number | null; error?: string; preview?: { revision: number; setlist: SharedSetlistPayload; changes: SetlistChanges | null } }

const describeChanges = (c: SetlistChanges | null) => {
  if (!c) return ['Not imported on this device yet: the whole setlist will be shown.']
  const lines = [
    c.added.length ? `Added: ${c.added.join(', ')}` : '',
    c.removed.length ? `Removed: ${c.removed.join(', ')}` : '',
    c.keyChanged.length ? `Key changed: ${c.keyChanged.join(', ')}` : '',
    c.changed.length ? `Chart or settings changed: ${c.changed.join(', ')}` : '',
    c.reordered ? 'Song order changed' : '',
  ].filter(Boolean)
  return lines.length ? lines : ['No song changes (name or details only).']
}

interface CloudSetlistSharingProps {
  /** Which tab of the Cloud Backup dialog: publishing ("share") or links opened here ("received"). */
  view: 'share' | 'received'
  /** Recovery code: needed to publish (it derives the share keys). Not needed to receive. */
  code: string | null
  onClose: () => void
}

/**
 * #690 Cloud setlist sharing (Advanced Tools > Cloud Backup). Publish is explicit and manual; each
 * changed publish is a new immutable revision. Recipients open the link (no cloud setup) and use
 * "Shared with me" to check for setlist updates by hand. Nothing here runs in the background or changes the
 * library: imports go through the existing shared setlist preview.
 */
const CloudSetlistSharing: React.FC<CloudSetlistSharingProps> = ({ view, code, onClose }) => {
  const setlists = useMemo<WebSetlist[]>(() => [...(readPersistedLibrary()?.setlists ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [])
  const [setlistId, setSetlistId] = useState('')
  const [current, setCurrent] = useState<Current | null>(null)
  const [conflict, setConflict] = useState<number | null>(null)
  const [confirmRevoke, setConfirmRevoke] = useState(false)
  const [followed, setFollowed] = useState<FollowedShare[]>(() => readFollowedShares())
  const [updates, setUpdates] = useState<Record<string, Update>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<Feedback>(null)

  const run = async (label: string, task: () => Promise<void>) => {
    if (busy) return
    setBusy(label)
    setFeedback(null)
    try { await task() } catch (error) { setFeedback({ type: 'error', text: message(error) }) } finally { setBusy(null) }
  }

  // Reads the share state of the chosen setlist once when it is picked.
  useEffect(() => {
    if (!code || !setlistId) return
    let cancelled = false
    void loadShares().then(async shares => {
      const remembered = readPublishedShares()[setlistId]
      const found = await shares.resolveShare(shares.api, code, setlistId, remembered?.generation ?? 0)
      if (cancelled) return
      setCurrent({ setlistId, ...found, link: shares.buildShareLink(window.location.origin, found.keys.id, found.keys.readKey) })
    }).catch(error => { if (!cancelled) setFeedback({ type: 'error', text: message(error) }) })
    return () => { cancelled = true }
  }, [code, setlistId])

  const pickSetlist = (id: string) => {
    setSetlistId(id)
    setCurrent(null)
    setConflict(null)
    setConfirmRevoke(false)
    setFeedback(null)
  }

  const publish = (base: number) => run('publish', async () => {
    if (!code || !current) return
    const library = readPersistedLibrary()
    const setlist = library?.setlists.find(s => s.id === current.setlistId)
    if (!library || !setlist) throw new Error('NOT_FOUND')
    const shares = await loadShares()
    const payload = sanitizeSetlistForShare(setlist, library.songs as ActiveSongState[])
    if (!payload.songs.length) { setFeedback({ type: 'error', text: 'This setlist has no songs to share.' }); return }
    const sealed = await shares.sealSharedSetlist(current.keys.id, current.keys.readKey, payload)
    // The sealed bytes must open again to the same setlist before anything is uploaded.
    const check = await shares.openSharedSetlist(current.keys.id, current.keys.readKey, sealed)
    if (JSON.stringify(check) !== JSON.stringify(payload)) throw new Error('INTEGRITY_CHECK_FAILED')
    const hash = await shares.shareContentHash(current.keys.writeToken, payload)
    try {
      const result = await shares.api.publish(current.keys, base, hash, sealed)
      savePublishedShare(current.setlistId, { generation: current.generation, revision: result.revision })
      setConflict(null)
      setCurrent({ ...current, meta: await shares.api.meta(current.keys.id) })
      setFeedback(result.unchanged
        ? { type: 'info', text: `No changes since revision ${result.revision}. Nothing new was published.` }
        : { type: 'success', text: `Published revision ${result.revision} (${payload.songs.length} songs). People with the link can now check for this update.` })
    } catch (error) {
      if (error instanceof shares.ShareConflictError) { setConflict(error.latest); return }
      throw error
    }
  })

  const revoke = () => run('revoke', async () => {
    if (!current) return
    const shares = await loadShares()
    await shares.api.revoke(current.keys)
    // The next publish of this setlist uses a new link; the old one stays turned off.
    savePublishedShare(current.setlistId, { generation: current.generation + 1, revision: 0 })
    setConfirmRevoke(false)
    if (code) {
      const next = await shares.resolveShare(shares.api, code, current.setlistId, current.generation + 1)
      setCurrent({ setlistId: current.setlistId, ...next, link: shares.buildShareLink(window.location.origin, next.keys.id, next.keys.readKey) })
    }
    setFeedback({ type: 'success', text: 'Link turned off. People who open it now see that it was turned off. Their imported copies stay on their devices. Publishing again makes a new link.' })
  })

  const checkUpdates = () => run('check', async () => {
    const shares = await loadShares()
    const next: Record<string, Update> = {}
    for (const share of followed) {
      try {
        next[share.id] = { share, latest: (await shares.api.meta(share.id))?.latest ?? null }
      } catch (error) {
        next[share.id] = { share, latest: null, error: message(error) }
      }
    }
    setUpdates(next)
  })

  const previewUpdate = (share: FollowedShare) => run(`preview:${share.id}`, async () => {
    const shares = await loadShares()
    const key = shares.fromBase64Url(share.key)
    if (!key) throw new Error('INTEGRITY_CHECK_FAILED')
    const { revision, data } = await shares.api.download(share.id, 'latest')
    const setlist = await shares.openSharedSetlist(share.id, key, data)
    const changes = share.fingerprints ? shares.compareFingerprints(share.fingerprints, await shares.songFingerprints(setlist)) : null
    setUpdates(all => ({ ...all, [share.id]: { share, latest: revision, preview: { revision, setlist, changes } } }))
  })

  const openImport = (share: FollowedShare, preview: NonNullable<Update['preview']>) => run(`open:${share.id}`, async () => {
    const shares = await loadShares()
    const fingerprints = await shares.songFingerprints(preview.setlist)
    openSharedSetlistPreview({
      setlist: preview.setlist,
      onImported: () => { saveFollowedShare({ id: share.id, key: share.key, name: preview.setlist.name, importedRevision: preview.revision, fingerprints }) },
    })
    onClose()
  })

  const forget = (id: string) => {
    forgetFollowedShare(id)
    setFollowed(readFollowedShares())
    setUpdates(all => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id)))
  }

  const meta = current?.meta
  const shared = !!meta && meta.latest > 0

  return (
    <>
      {feedback && (
        <p role={feedback.type === 'error' ? 'alert' : 'status'} data-testid="cloud-share-feedback" className={feedback.type === 'error' ? tone.error : feedback.type === 'success' ? tone.success : tone.info}>
          {feedback.text}
        </p>
      )}

      {view === 'share' && code && (
        <AppModalSection title="Share a setlist">
          <p className="text-xs text-app-muted">Only this setlist's songs are shared. Your team chooses when to update.</p>
          <select
            data-testid="cloud-share-setlist"
            aria-label="Setlist to share"
            value={setlistId}
            onChange={event => pickSetlist(event.target.value)}
            className="w-full min-h-11 bg-app-base border border-app-border rounded-xl px-3 py-2 text-sm text-app-heading"
          >
            <option value="">Choose a setlist…</option>
            {setlists.map(s => <option key={s.id} value={s.id}>{s.name} ({s.songs.length})</option>)}
          </select>
          {setlistId && !current && !feedback && <p className="text-xs text-app-muted">Checking…</p>}
          {current && (
            <div className="space-y-2" data-testid="cloud-share-current">
              <p data-testid="cloud-share-state" className="text-xs text-app-heading">
                {shared ? `Shared: revision ${meta.latest}${meta.revisions[0] ? `, ${formatDate(meta.revisions[0].createdAt)}` : ''}` : 'Not shared yet.'}
              </p>
              {conflict !== null ? (
                <div className="space-y-2">
                  <p role="alert" data-testid="cloud-share-conflict" className={tone.warning}>
                    Revision {conflict} was published from another device after this device last looked. Nothing was published.
                  </p>
                  <button type="button" data-testid="cloud-share-publish-over" disabled={!!busy} className={outlinedButton} onClick={() => { void publish(conflict) }}>
                    Publish this device&apos;s version as revision {conflict + 1}
                  </button>
                </div>
              ) : (
                <button type="button" data-testid="cloud-share-publish" disabled={!!busy} className={primaryButton} onClick={() => { void publish(meta?.latest ?? 0) }}>
                  <Share2 className="w-4 h-4" aria-hidden="true" /> {busy === 'publish' ? 'Publishing…' : shared ? 'Publish update' : 'Publish'}
                </button>
              )}
              {shared && (
                <>
                  <div className="flex items-center gap-2">
                    <input readOnly data-testid="cloud-share-link" aria-label="Share link" value={current.link} onFocus={event => event.target.select()}
                      className="flex-1 min-w-0 min-h-11 bg-app-base border border-app-border rounded-xl px-3 py-2 text-xs font-mono text-app-heading" />
                    <button type="button" aria-label="Copy share link" className={secondaryButton}
                      onClick={() => { void navigator.clipboard?.writeText(current.link).then(() => setFeedback({ type: 'info', text: 'Link copied.' })).catch(() => {}) }}>
                      <Copy className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                  <ul data-testid="cloud-share-history" className="text-xs text-app-muted space-y-1">
                    {meta.revisions.slice(0, 5).map(r => <li key={r.n}>Revision {r.n}: {formatDate(r.createdAt)}</li>)}
                  </ul>
                  {confirmRevoke ? (
                    <button type="button" data-testid="cloud-share-revoke-confirm" disabled={!!busy} className={dangerButton} onClick={() => { void revoke() }}>
                      Confirm: turn off this link for everyone
                    </button>
                  ) : (
                    <button type="button" data-testid="cloud-share-revoke" disabled={!!busy} className={outlinedButton} onClick={() => setConfirmRevoke(true)}>
                      <Link2 className="w-4 h-4" aria-hidden="true" /> Turn off link…
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </AppModalSection>
      )}

      {view === 'received' && (
      <AppModalSection title="Shared with me">
        {followed.length === 0 ? (
          <p data-testid="cloud-share-followed-empty" className="text-xs text-app-muted">Cloud setlist links you open show up here.</p>
        ) : (
          <>
            <button type="button" data-testid="cloud-share-check" disabled={!!busy} className={outlinedButton} onClick={() => { void checkUpdates() }}>
              <RefreshCw className="w-4 h-4" aria-hidden="true" /> {busy === 'check' ? 'Checking…' : 'Check shared setlists'}
            </button>
            <ul data-testid="cloud-share-followed" className="space-y-3">
              {followed.map(share => {
                const update = updates[share.id]
                const newer = update?.latest != null && update.latest > (share.importedRevision ?? 0)
                return (
                  <li key={share.id} className="space-y-2 text-xs text-app-heading">
                    <p className="font-semibold break-words">{share.name}</p>
                    <p className="text-app-muted">
                      This device: {share.importedRevision ? `revision ${share.importedRevision}` : 'not imported yet'}
                      {update && !update.error && ` · Cloud: ${update.latest ? `revision ${update.latest}` : 'nothing published'}`}
                    </p>
                    {update?.error && <p className="text-status-error">{update.error}</p>}
                    {update && !update.error && !newer && update.latest !== null && <p className="text-app-muted">Up to date.</p>}
                    {newer && !update.preview && (
                      <button type="button" data-testid="cloud-share-preview" disabled={!!busy} className={secondaryButton} onClick={() => { void previewUpdate(share) }}>
                        {busy === `preview:${share.id}` ? 'Loading…' : `Preview revision ${update.latest}`}
                      </button>
                    )}
                    {update?.preview && (
                      <div className="space-y-2" data-testid="cloud-share-changes">
                        <ul className="text-app-muted list-disc pl-4">{describeChanges(update.preview.changes).map(line => <li key={line}>{line}</li>)}</ul>
                        <button type="button" data-testid="cloud-share-open-import" disabled={!!busy} className={primaryButton} onClick={() => { void openImport(share, update.preview!) }}>
                          Open import preview
                        </button>
                        <p className="text-app-muted">Importing adds this revision as a setlist. Your current copy stays as it is.</p>
                      </div>
                    )}
                    <button type="button" className="min-h-11 text-app-muted underline" onClick={() => forget(share.id)}>Remove from this list</button>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </AppModalSection>
      )}
    </>
  )
}

export default CloudSetlistSharing
