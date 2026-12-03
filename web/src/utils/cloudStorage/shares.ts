/**
 * #690 Cloud setlist sharing (client). Only loaded through a dynamic import.
 *
 * - The share id is derived from the recovery code and the setlist id, so the same setlist gets the
 *   same link on every device that has the code (after a restore, say). A revoked link stays dead:
 *   publishing again moves to the next "generation" and so to a new id and link.
 * - The read key is derived per share and travels only in the link's #fragment, which browsers never
 *   send to a server. The Worker stores ciphertext and cannot read setlists.
 * - The write token is derived per share; the Worker keeps only its hash. Recipients get no token.
 * - The content hash is an HMAC under the write token, so the Worker can skip unchanged publishes
 *   without being able to confirm guesses about the content.
 */
import { CloudStorageError } from './adapter'
import { CLOUD_BACKUP_API } from './gatewayAdapter'
import { normalizeRecoveryCode } from './vault'
import { validateSharedSetlistPayload, type SharedSetlistPayload, type SharedSetlistSong } from '../sharedSetlist'

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

const SALT = new TextEncoder().encode('gtar-cloud-share-v1')
const FORMAT_VERSION = 1
const IV_BYTES = 12
export const SHARE_ID = /^[0-9a-f]{32}$/
export const MAX_GENERATIONS = 50
export const LINK_PARAM = 'cloudSetlist'

export interface ShareKeys { id: string; readKey: Uint8Array; writeToken: string }
export interface ShareRevisionInfo { n: number; createdAt: string; size: number }
export interface ShareMeta { id: string; latest: number; revoked: boolean; revisions: ShareRevisionInfo[] }

const enc = (text: string) => new TextEncoder().encode(text)
const hex = (bytes: ArrayBuffer | Uint8Array) => [...(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))].map(b => b.toString(16).padStart(2, '0')).join('')

export function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromBase64Url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null
  try {
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4))
    return Uint8Array.from(binary, c => c.charCodeAt(0))
  } catch {
    return null
  }
}

async function material(code: string): Promise<CryptoKey> {
  const normalized = normalizeRecoveryCode(code)
  if (!normalized) throw new Error('INVALID_RECOVERY_CODE')
  return crypto.subtle.importKey('raw', enc(normalized), 'HKDF', false, ['deriveBits'])
}
const derive = async (key: CryptoKey, info: string, bits: number) =>
  new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: SALT, info: enc(info) }, key, bits))

/** Keys for one setlist share. `generation` moves on after a revoke so a new link is used. */
export async function deriveShareKeys(code: string, setlistId: string, generation = 0): Promise<ShareKeys> {
  const key = await material(code)
  const id = hex(await derive(key, `share-id:${setlistId}:${generation}`, 128))
  const readKey = await derive(key, `share-read:${id}`, 256)
  const writeToken = hex(await derive(key, `share-write:${id}`, 256))
  return { id, readKey, writeToken }
}

export function buildShareLink(origin: string, id: string, readKey: Uint8Array): string {
  return `${origin}/?${LINK_PARAM}=${id}#k=${toBase64Url(readKey)}`
}

/** Reads a cloud share link (or the current location). Null when it is not a complete one. */
export function parseShareLink(href: string): { id: string; readKey: Uint8Array } | null {
  let url: URL
  try { url = new URL(href) } catch { return null }
  const id = url.searchParams.get(LINK_PARAM) ?? ''
  const key = fromBase64Url(new URLSearchParams(url.hash.replace(/^#/, '')).get('k') ?? '')
  if (!SHARE_ID.test(id) || !key || key.length !== 32) return null
  return { id, readKey: key }
}

const aesKey = (raw: Uint8Array, usage: KeyUsage) => crypto.subtle.importKey('raw', raw as Uint8Array<ArrayBuffer>, 'AES-GCM', false, [usage])
const aad = (id: string) => enc(`gtar-share-v1:${id}`)

/** Layout: [version byte][12-byte IV][AES-GCM ciphertext + tag], share id bound as associated data. */
export async function sealSharedSetlist(id: string, readKey: Uint8Array, payload: SharedSetlistPayload): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(id) }, await aesKey(readKey, 'encrypt'), enc(JSON.stringify(payload)))
  const out = new Uint8Array(1 + IV_BYTES + cipher.byteLength)
  out[0] = FORMAT_VERSION
  out.set(iv, 1)
  out.set(new Uint8Array(cipher), 1 + IV_BYTES)
  return out
}

/** Decrypts and validates fail-closed with the same checks as the existing share link. */
export async function openSharedSetlist(id: string, readKey: Uint8Array, data: ArrayBuffer | Uint8Array): Promise<SharedSetlistPayload> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  if (bytes.length <= 1 + IV_BYTES || bytes[0] !== FORMAT_VERSION) throw new CloudStorageError('UNKNOWN_FORMAT')
  let json: string
  try {
    json = new TextDecoder().decode(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(1, 1 + IV_BYTES), additionalData: aad(id) }, await aesKey(readKey, 'decrypt'), bytes.slice(1 + IV_BYTES)))
  } catch {
    throw new CloudStorageError('INTEGRITY_CHECK_FAILED')
  }
  let parsed: unknown
  try { parsed = JSON.parse(json) } catch { throw new CloudStorageError('INVALID_SHARE') }
  const validated = validateSharedSetlistPayload(parsed)
  if (!validated.isValid) throw new CloudStorageError('INVALID_SHARE')
  return validated.setlist
}

/** The publish time is left out, so republishing unchanged content is recognised as unchanged. */
export async function shareContentHash(writeToken: string, payload: SharedSetlistPayload): Promise<string> {
  const content = { ...payload, createdAt: undefined }
  const key = await crypto.subtle.importKey('raw', enc(writeToken), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return hex(await crypto.subtle.sign('HMAC', key, enc(JSON.stringify(content))))
}

/** Short per-song fingerprints, kept by recipients to preview what an update changes. */
export interface SongFingerprint { title: string; artist: string; key: string; content: string }
export async function songFingerprints(payload: SharedSetlistPayload): Promise<SongFingerprint[]> {
  return Promise.all(payload.songs.map(async (song: SharedSetlistSong) => ({
    title: song.title, artist: song.artist ?? '', key: song.key ?? '',
    content: hex(await crypto.subtle.digest('SHA-256', enc(JSON.stringify({ ...song, title: undefined, artist: undefined, key: undefined })))).slice(0, 16),
  })))
}

export interface SetlistChanges { added: string[]; removed: string[]; changed: string[]; keyChanged: string[]; reordered: boolean }
const songId = (s: SongFingerprint) => `${s.title.trim().toLowerCase()}\u0000${s.artist.trim().toLowerCase()}`

export function compareFingerprints(before: SongFingerprint[], after: SongFingerprint[]): SetlistChanges {
  const old = new Map(before.map(s => [songId(s), s]))
  const next = new Map(after.map(s => [songId(s), s]))
  const changes: SetlistChanges = { added: [], removed: [], changed: [], keyChanged: [], reordered: false }
  for (const song of after) {
    const prior = old.get(songId(song))
    if (!prior) changes.added.push(song.title)
    else {
      if (prior.key !== song.key) changes.keyChanged.push(`${song.title} (${prior.key || '?'} → ${song.key || '?'})`)
      if (prior.content !== song.content) changes.changed.push(song.title)
    }
  }
  for (const song of before) if (!next.has(songId(song))) changes.removed.push(song.title)
  const kept = (list: SongFingerprint[], other: Map<string, SongFingerprint>) => list.map(songId).filter(id => other.has(id))
  changes.reordered = kept(before, next).join('\n') !== kept(after, old).join('\n')
  return changes
}

async function errorCode(response: Response): Promise<{ code: string; latest?: number }> {
  try {
    const body = await response.json() as { error?: unknown; latest?: unknown }
    if (typeof body?.error === 'string') return { code: body.error, latest: typeof body.latest === 'number' ? body.latest : undefined }
  } catch { /* non-JSON answer */ }
  return { code: `HTTP_${response.status}` }
}

export class ShareConflictError extends CloudStorageError {
  readonly latest: number
  constructor(latest: number) { super('CONFLICT'); this.latest = latest }
}

export function createShareApi(fetchImpl: FetchLike = (input, init) => fetch(input, init)) {
  const call = async (path: string, init: RequestInit): Promise<Response> => {
    try {
      return await fetchImpl(`${CLOUD_BACKUP_API}/shares/${path}`, { cache: 'no-store', credentials: 'same-origin', ...init })
    } catch {
      throw new CloudStorageError('NETWORK')
    }
  }
  const fail = async (response: Response): Promise<never> => {
    const { code, latest } = await errorCode(response)
    if (code === 'CONFLICT' && latest !== undefined) throw new ShareConflictError(latest)
    throw new CloudStorageError(code)
  }
  const checkId = (id: string) => { if (!SHARE_ID.test(id)) throw new CloudStorageError('INVALID_REQUEST') }

  return {
    /** Null when nothing was ever published under this id. Throws REVOKED for a revoked share. */
    async meta(id: string): Promise<ShareMeta | null> {
      checkId(id)
      const response = await call(id, { method: 'GET', headers: { Accept: 'application/json' } })
      if (response.status === 404) return null
      if (!response.ok) return fail(response)
      const body = await response.json() as ShareMeta
      if (typeof body?.latest !== 'number' || !Array.isArray(body.revisions)) throw new CloudStorageError('INVALID_RESPONSE')
      return body
    },
    async download(id: string, revision: number | 'latest'): Promise<{ revision: number; data: ArrayBuffer }> {
      checkId(id)
      const response = await call(revision === 'latest' ? `${id}/latest` : `${id}/r/${revision}`, { method: 'GET' })
      if (!response.ok) return fail(response)
      const n = Number(response.headers.get('X-GTAR-Revision'))
      if (!Number.isInteger(n) || n < 1) throw new CloudStorageError('INVALID_RESPONSE')
      return { revision: n, data: await response.arrayBuffer() }
    },
    /** `base` is the revision this device last saw (0 for a first publish). */
    async publish(keys: ShareKeys, base: number, contentHash: string, sealed: Uint8Array): Promise<{ revision: number; unchanged: boolean }> {
      checkId(keys.id)
      const response = await call(keys.id, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/octet-stream', 'X-GTAR-Share-Token': keys.writeToken,
          'X-GTAR-Base-Revision': String(base), 'X-GTAR-Content-Hash': contentHash,
        },
        body: sealed as BodyInit,
      })
      if (!response.ok) return fail(response)
      const body = await response.json() as { revision?: unknown; unchanged?: unknown }
      if (typeof body.revision !== 'number') throw new CloudStorageError('INVALID_RESPONSE')
      return { revision: body.revision, unchanged: body.unchanged === true }
    },
    async revoke(keys: ShareKeys): Promise<void> {
      checkId(keys.id)
      const response = await call(keys.id, { method: 'DELETE', headers: { 'X-GTAR-Share-Token': keys.writeToken } })
      if (!response.ok && response.status !== 404) await fail(response)
    },
  }
}
export type ShareApi = ReturnType<typeof createShareApi>

/**
 * Finds the share in use for a setlist: the first generation that is not revoked, starting from the
 * one this device remembers. `meta` is null when that generation was never published.
 */
export async function resolveShare(api: ShareApi, code: string, setlistId: string, fromGeneration = 0):
  Promise<{ generation: number; keys: ShareKeys; meta: ShareMeta | null }> {
  for (let generation = fromGeneration; generation < fromGeneration + MAX_GENERATIONS; generation++) {
    const keys = await deriveShareKeys(code, setlistId, generation)
    try {
      return { generation, keys, meta: await api.meta(keys.id) }
    } catch (error) {
      if ((error as CloudStorageError)?.code !== 'REVOKED') throw error
    }
  }
  throw new CloudStorageError('TOO_MANY_REVOKED')
}
