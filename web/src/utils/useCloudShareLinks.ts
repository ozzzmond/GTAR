import { useCallback, useEffect, useRef } from 'react'
import { cloudBackupBuildEnabled } from './cloudBackupSettings'
import { OPEN_SHARED_SETLIST_EVENT, saveFollowedShare, type OpenSharedSetlistDetail } from './cloudSharing'
import type { SharedSetlistPayload } from './sharedSetlist'

const LINK_ERRORS: Record<string, string> = {
  REVOKED: 'This shared setlist link was turned off by the person who shared it.',
  NOT_FOUND: 'This shared setlist link has nothing in it yet, or it was removed.',
  DISABLED: 'Cloud setlist links are not available on this GTAR server.',
  NETWORK: 'Could not load the shared setlist. Check your connection and open the link again.',
  INTEGRITY_CHECK_FAILED: 'This shared setlist link is incomplete or damaged. Ask for the link again.',
  INVALID_LINK: 'This shared setlist link is incomplete. Ask for the link again.',
}

/**
 * #690 Receiving a cloud setlist link (/?cloudSetlist=<id>#k=<key>) and the "open preview" hand-off.
 * Opening a link needs no cloud setup and works with the Cloud Backup switch on or off; it ends in
 * the same import preview as the existing share link. Builds without cloud (PROD, GTAR1) skip this.
 */
export function useCloudShareLinks(
  setIncomingSharedSetlist: (setlist: SharedSetlistPayload | null) => void,
  notify: (message: string) => void,
) {
  const pending = useRef<OpenSharedSetlistDetail | null>(null)
  const notifyRef = useRef(notify)
  useEffect(() => { notifyRef.current = notify }, [notify])

  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<OpenSharedSetlistDetail>).detail
      if (!detail?.setlist) return
      pending.current = detail
      setIncomingSharedSetlist(detail.setlist)
    }
    window.addEventListener(OPEN_SHARED_SETLIST_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_SHARED_SETLIST_EVENT, onOpen)
  }, [setIncomingSharedSetlist])

  useEffect(() => {
    if (!cloudBackupBuildEnabled) return
    const href = window.location.href
    if (!new URL(href).searchParams.has('cloudSetlist')) return
    // The link (and its key) leaves the address bar and history entry at once.
    try {
      const clean = new URL(href)
      clean.searchParams.delete('cloudSetlist')
      clean.hash = ''
      window.history.replaceState(window.history.state, '', clean.pathname + clean.search)
    } catch { /* ignore */ }
    // No cancel on cleanup: the address bar is already clean, so a re-run (StrictMode) would not retry.
    void import('./cloudStorage/shares').then(async shares => {
      const link = shares.parseShareLink(href)
      if (!link) throw new Error('INVALID_LINK')
      const api = shares.createShareApi()
      const { revision, data } = await api.download(link.id, 'latest')
      const setlist = await shares.openSharedSetlist(link.id, link.readKey, data)
      const fingerprints = await shares.songFingerprints(setlist)
      const key = shares.toBase64Url(link.readKey)
      saveFollowedShare({ id: link.id, key, name: setlist.name })
      pending.current = { setlist, onImported: () => { saveFollowedShare({ id: link.id, key, name: setlist.name, importedRevision: revision, fingerprints }) } }
      setIncomingSharedSetlist(setlist)
    }).catch((error: unknown) => {
      const code = error instanceof Error ? ((error as { code?: string }).code ?? error.message) : ''
      notifyRef.current(LINK_ERRORS[code] ?? 'Could not open this shared setlist link.')
    })
  }, [setIncomingSharedSetlist])

  /** Call after the preview imports `shared`; runs the opener's follow-up only for that same setlist. */
  const afterImport = useCallback((shared: SharedSetlistPayload) => {
    const detail = pending.current
    pending.current = null
    if (detail?.setlist === shared) detail.onImported?.()
  }, [])
  const clearPending = useCallback(() => { pending.current = null }, [])
  return { afterImport, clearPending }
}
