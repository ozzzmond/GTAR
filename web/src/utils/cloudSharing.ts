/**
 * #690 Cloud setlist sharing: what this device remembers, and the hand-off to the existing shared
 * setlist import preview. No cloud code here, so the app can import it statically.
 */
import type { SharedSetlistPayload } from './sharedSetlist'
import type { SongFingerprint } from './cloudStorage/shares'

/** Publisher side: per setlist, the share generation in use and the last revision this device saw. */
export const CLOUD_SHARES_PUBLISHED_KEY = 'gtar_cloud_shares_published'
/** Recipient side: cloud shares opened from a link, for "Check shared setlists". */
export const CLOUD_SHARES_FOLLOWED_KEY = 'gtar_cloud_shares_followed'
export const OPEN_SHARED_SETLIST_EVENT = 'gtar-open-shared-setlist'
export const MAX_FOLLOWED_SHARES = 50

export interface PublishedShare { generation: number; revision: number }
export interface FollowedShare {
  id: string
  /** Read key (base64url) from the link; it is in the link anyway and lets the device check for setlist updates. */
  key: string
  name: string
  /** Revision last imported on this device, or null when it was only opened. */
  importedRevision: number | null
  /** Fingerprints of the imported revision, to preview what an update changes. */
  fingerprints: SongFingerprint[] | null
  openedAt: string
}

type Store = Pick<Storage, 'getItem' | 'setItem'>
const safeStorage = (): Store | null => { try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null } }
function readJson(storage: Store | null, key: string, fallback: unknown): unknown {
  try { const raw = storage?.getItem(key); return raw ? JSON.parse(raw) as unknown : fallback } catch { return fallback }
}
const writeJson = (storage: Store | null, key: string, value: unknown): boolean => {
  try { storage?.setItem(key, JSON.stringify(value)); return !!storage } catch { return false }
}

export function readPublishedShares(storage: Store | null = safeStorage()): Record<string, PublishedShare> {
  const value = readJson(storage, CLOUD_SHARES_PUBLISHED_KEY, {})
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, PublishedShare> : {}
}

export function savePublishedShare(setlistId: string, share: PublishedShare | null, storage: Store | null = safeStorage()): boolean {
  const all = readPublishedShares(storage)
  if (share) all[setlistId] = share
  else delete all[setlistId]
  return writeJson(storage, CLOUD_SHARES_PUBLISHED_KEY, all)
}

export function readFollowedShares(storage: Store | null = safeStorage()): FollowedShare[] {
  const value = readJson(storage, CLOUD_SHARES_FOLLOWED_KEY, [])
  return Array.isArray(value) ? value.filter((s): s is FollowedShare => !!s && typeof s.id === 'string' && typeof s.key === 'string') : []
}

/** Adds or updates one followed share (newest first); fields not given are kept. */
export function saveFollowedShare(update: Partial<FollowedShare> & Pick<FollowedShare, 'id' | 'key'>, storage: Store | null = safeStorage()): boolean {
  const all = readFollowedShares(storage)
  const prior = all.find(s => s.id === update.id)
  const next: FollowedShare = {
    name: 'Shared setlist', importedRevision: null, fingerprints: null, openedAt: new Date().toISOString(), ...prior, ...update,
  }
  return writeJson(storage, CLOUD_SHARES_FOLLOWED_KEY, [next, ...all.filter(s => s.id !== update.id)].slice(0, MAX_FOLLOWED_SHARES))
}

export function forgetFollowedShare(id: string, storage: Store | null = safeStorage()): boolean {
  return writeJson(storage, CLOUD_SHARES_FOLLOWED_KEY, readFollowedShares(storage).filter(s => s.id !== id))
}

export interface OpenSharedSetlistDetail {
  setlist: SharedSetlistPayload
  /** Called after the user imports it from the preview (not when they dismiss it). */
  onImported?: () => void
}

/** Opens the existing shared setlist import preview, the same one the existing share link uses. */
export function openSharedSetlistPreview(detail: OpenSharedSetlistDetail): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<OpenSharedSetlistDetail>(OPEN_SHARED_SETLIST_EVENT, { detail }))
}
