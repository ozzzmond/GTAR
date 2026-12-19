/**
 * #689 Cloud Backup Worker (owner decision 2026-12-03: GTAR Worker + private R2 bucket).
 *
 * The browser encrypts every backup with a key derived from the user's recovery code before upload,
 * so this Worker and the bucket only ever hold ciphertext. A vault is addressed by an id that is also
 * derived from the recovery code; the code itself never leaves the device.
 *
 * Layout per vault: v/<vault>/h/<backupId> (bounded history), v/<vault>/latest (copy of the newest) and
 * v/<vault>/names (#825, one small encrypted blob of custom backup names).
 * The newest copy is replaced only after its history object is stored, so a failed upload keeps the
 * last known-good backup. Without CLOUDBACKUP_MODE=enabled, a bucket and an origin, every request
 * answers 503 DISABLED. One Worker and bucket per environment (#716): gtar-cloud-backup-dev (DEV and
 * previews), gtar-cloud-backup-prod (GTAR PROD), gtar1-cloud-backup-prod (GTAR1 Production, GTAR1
 * Cloudflare account). GTAR1 Demo has none.
 */

interface R2ObjectLike { key: string; size: number; uploaded: Date; etag?: string; customMetadata?: Record<string, string> }
interface R2BodyLike extends R2ObjectLike { arrayBuffer(): Promise<ArrayBuffer> }
interface R2BucketLike {
  /** With onlyIf, R2 returns null when the condition fails and nothing is written. */
  put(key: string, value: ArrayBuffer | string, options?: { customMetadata?: Record<string, string>; onlyIf?: { etagMatches?: string } }): Promise<unknown>
  get(key: string): Promise<R2BodyLike | null>
  list(options: { prefix: string; cursor?: string; limit?: number }): Promise<{ objects: R2ObjectLike[]; truncated: boolean; cursor?: string }>
  delete(keys: string | string[]): Promise<void>
}
export interface CloudBackupEnv {
  CLOUDBACKUP_MODE?: string
  CLOUDBACKUP_ORIGIN?: string
  CLOUDBACKUP_HISTORY?: string
  CLOUDBACKUP_BUCKET?: R2BucketLike
  /** #716: Workers rate limiting binding, keyed per client IP. Absent means no limit (local tests). */
  CLOUDBACKUP_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> }
}

export const MAX_BACKUP_BYTES = 25 * 1024 * 1024
export const MAX_NAMES_BYTES = 16 * 1024
export const DEFAULT_HISTORY = 5
const MAX_HISTORY = 20
const VAULT = /^[0-9a-f]{64}$/
const BACKUP_ID = /^[0-9a-z]{9}-[0-9a-f]{8}$/

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
const binary = (data: ArrayBuffer, id: string) => new Response(data, { headers: {
  'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-GTAR-Backup-Id': id,
} })

const historyLimit = (env: CloudBackupEnv) => {
  const value = Number(env.CLOUDBACKUP_HISTORY ?? DEFAULT_HISTORY)
  return Number.isInteger(value) && value >= 1 && value <= MAX_HISTORY ? value : DEFAULT_HISTORY
}

const newBackupId = (now: number) => {
  const random = new Uint8Array(4)
  crypto.getRandomValues(random)
  return `${now.toString(36).padStart(9, '0')}-${[...random].map(b => b.toString(16).padStart(2, '0')).join('')}`
}

async function listHistory(bucket: R2BucketLike, vault: string): Promise<R2ObjectLike[]> {
  const prefix = `v/${vault}/h/`
  const objects: R2ObjectLike[] = []
  let cursor: string | undefined
  do {
    const page = await bucket.list({ prefix, cursor, limit: 1000 })
    objects.push(...page.objects)
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  // Ids start with a fixed-width time, so key order is age order (oldest first).
  return objects.sort((a, b) => a.key.localeCompare(b.key))
}

const describe = (object: R2ObjectLike) => ({
  id: object.key.slice(object.key.lastIndexOf('/') + 1),
  createdAt: object.uploaded.toISOString(),
  size: object.size,
})

/** Exact https origins, or "https://*.example.dev" for one subdomain level (Pages preview deployments). */
export function originAllowed(origin: string | null, allowed: string): boolean {
  if (!origin) return false
  let url: URL
  try { url = new URL(origin) } catch { return false }
  if (url.protocol !== 'https:' || url.origin !== origin) return false
  return allowed.split(',').map(entry => entry.trim()).some(entry => {
    if (!entry.startsWith('https://*.')) return entry === origin
    const suffix = entry.slice('https://*'.length)
    const label = url.hostname.slice(0, -suffix.length)
    return url.hostname.endsWith(suffix) && /^[a-z0-9-]+$/.test(label)
  })
}

async function readBody(request: Request): Promise<ArrayBuffer | null> {
  const declared = Number(request.headers.get('Content-Length') ?? '0')
  if (declared > MAX_BACKUP_BYTES) return null
  const data = await request.arrayBuffer()
  return data.byteLength > 0 && data.byteLength <= MAX_BACKUP_BYTES ? data : null
}

export async function handleCloudBackup(request: Request, env: CloudBackupEnv, now = () => Date.now()): Promise<Response> {
  const bucket = env.CLOUDBACKUP_BUCKET
  if (env.CLOUDBACKUP_MODE !== 'enabled' || !bucket || !env.CLOUDBACKUP_ORIGIN) return reply({ error: 'DISABLED' }, 503)
  const url = new URL(request.url)
  const origin = request.headers.get('Origin')
  if (url.search || request.headers.has('Cookie')) return reply({ error: 'DENIED' }, 403)
  // /status only says whether the service is set up; it touches no vault.
  const path = url.pathname
  if (path === '/status' && request.method === 'GET') return reply({ ready: true })
  // #716: PROD is public, so every vault and share call is limited per client IP. The Pages gateway
  // forwards CF-Connecting-IP; anything without it shares one bucket and is limited together.
  if (env.CLOUDBACKUP_LIMITER) {
    const key = request.headers.get('CF-Connecting-IP') || 'unknown'
    const { success } = await env.CLOUDBACKUP_LIMITER.limit({ key })
    if (!success) return new Response(JSON.stringify({ error: 'RATE_LIMITED' }), { status: 429, headers: {
      'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Retry-After': '60',
    } })
  }
  // Browsers omit Origin on same-origin GETs, so only a present, foreign Origin is refused here; the
  // vault id (derived from the recovery code) is what grants access, and a PUT always carries Origin.
  if (origin !== null && !originAllowed(origin, env.CLOUDBACKUP_ORIGIN)) return reply({ error: 'DENIED' }, 403)
  if (request.method !== 'GET' && origin === null) return reply({ error: 'DENIED' }, 403)
  if (request.headers.get('Sec-Fetch-Site') === 'cross-site') return reply({ error: 'DENIED' }, 403)

  if (path === '/shares' || path.startsWith('/shares/')) return handleShares(request, bucket, path, now)
  if (path.startsWith('/passkeys/')) return handlePasskeys(request, bucket, path)

  const vault = request.headers.get('X-GTAR-Vault') ?? ''
  if (!VAULT.test(vault)) return reply({ error: 'INVALID_REQUEST' }, 400)
  const base = `v/${vault}`

  try {
    if (path === '/backups' && request.method === 'PUT') {
      const data = await readBody(request)
      if (!data) return reply({ error: 'TOO_LARGE_OR_EMPTY', maxBytes: MAX_BACKUP_BYTES }, 413)
      const id = newBackupId(now())
      await bucket.put(`${base}/h/${id}`, data)
      await bucket.put(`${base}/latest`, data, { customMetadata: { id } })
      const history = await listHistory(bucket, vault)
      const stale = history.slice(0, Math.max(0, history.length - historyLimit(env))).map(o => o.key)
      if (stale.length) await bucket.delete(stale)
      return reply({ id, size: data.byteLength, kept: Math.min(history.length, historyLimit(env)) })
    }
    // #825 one small encrypted blob of custom backup names per vault. Opaque to the Worker; the newest write wins.
    if (path === '/backup-names' && request.method === 'GET') {
      const object = await bucket.get(`${base}/names`)
      if (!object) return reply({ error: 'NOT_FOUND' }, 404)
      return binary(await object.arrayBuffer(), 'names')
    }
    if (path === '/backup-names' && request.method === 'PUT') {
      const declared = Number(request.headers.get('Content-Length') ?? '0')
      if (declared > MAX_NAMES_BYTES) return reply({ error: 'TOO_LARGE_OR_EMPTY', maxBytes: MAX_NAMES_BYTES }, 413)
      const data = await request.arrayBuffer()
      if (!data.byteLength || data.byteLength > MAX_NAMES_BYTES) return reply({ error: 'TOO_LARGE_OR_EMPTY', maxBytes: MAX_NAMES_BYTES }, 413)
      await bucket.put(`${base}/names`, data)
      return reply({ stored: true })
    }
    if (path === '/backups' && request.method === 'GET') {
      const history = await listHistory(bucket, vault)
      return reply({ backups: history.map(describe).reverse() })
    }
    if (path === '/backups/latest' && request.method === 'GET') {
      const object = await bucket.get(`${base}/latest`)
      if (!object) return reply({ error: 'NOT_FOUND' }, 404)
      return binary(await object.arrayBuffer(), object.customMetadata?.id ?? 'latest')
    }
    const match = /^\/backups\/([^/]+)$/.exec(path)
    if (match && request.method === 'GET') {
      if (!BACKUP_ID.test(match[1])) return reply({ error: 'INVALID_REQUEST' }, 400)
      const object = await bucket.get(`${base}/h/${match[1]}`)
      if (!object) return reply({ error: 'NOT_FOUND' }, 404)
      return binary(await object.arrayBuffer(), match[1])
    }
    return reply({ error: 'INVALID_REQUEST' }, 400)
  } catch {
    return reply({ error: 'UNAVAILABLE' }, 503)
  }
}

// #773 optional passkey unlock. The browser wraps the recovery code with a key derived from the
// passkey's WebAuthn PRF output and stores only that ciphertext here, addressed by the SHA-256 of the
// credential id (which a discoverable-credential sign-in in a fresh browser reveals). The Worker
// never sees the PRF output, the code or the vault key. Removing it needs the vault id, which is
// recorded as metadata when the entry is stored. The recovery code stays the independent fallback.
export const MAX_PASSKEY_BYTES = 1024
const PASSKEY_PATH = /^\/passkeys\/([0-9a-f]{64})$/

async function handlePasskeys(request: Request, bucket: R2BucketLike, path: string): Promise<Response> {
  const match = PASSKEY_PATH.exec(path)
  if (!match) return reply({ error: 'INVALID_REQUEST' }, 400)
  const key = `p/${match[1]}`
  try {
    if (request.method === 'GET') {
      const object = await bucket.get(key)
      if (!object) return reply({ error: 'NOT_FOUND' }, 404)
      return new Response(await object.arrayBuffer(), { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } })
    }
    const vault = request.headers.get('X-GTAR-Vault') ?? ''
    if (!VAULT.test(vault)) return reply({ error: 'INVALID_REQUEST' }, 400)
    if (request.method === 'PUT') {
      // Credential ids are random per enrollment: an existing entry is never replaced by another vault.
      const existing = await bucket.get(key)
      if (existing) return reply({ error: 'DENIED' }, 403)
      const declared = Number(request.headers.get('Content-Length') ?? '0')
      if (declared > MAX_PASSKEY_BYTES) return reply({ error: 'TOO_LARGE_OR_EMPTY', maxBytes: MAX_PASSKEY_BYTES }, 413)
      const data = await request.arrayBuffer()
      if (!data.byteLength || data.byteLength > MAX_PASSKEY_BYTES) return reply({ error: 'TOO_LARGE_OR_EMPTY', maxBytes: MAX_PASSKEY_BYTES }, 413)
      await bucket.put(key, data, { customMetadata: { vault } })
      return reply({ stored: true })
    }
    if (request.method === 'DELETE') {
      const object = await bucket.get(key)
      if (!object) return reply({ removed: true })
      if (object.customMetadata?.vault !== vault) return reply({ error: 'DENIED' }, 403)
      await bucket.delete(key)
      return reply({ removed: true })
    }
    return reply({ error: 'INVALID_REQUEST' }, 400)
  } catch {
    return reply({ error: 'UNAVAILABLE' }, 503)
  }
}

// #690 Cloud setlist sharing. A share is a numbered list of immutable, encrypted revisions of one
// setlist. The share id and the read key travel in the link (the key only in the URL fragment, so it
// never reaches a server); the Worker sees ciphertext. Publishing, updating and revoking need the
// publisher's write token, which the Worker keeps only as a SHA-256 hash.
//   s/<id>/meta           JSON: token hash, latest revision, revisions, revoked flag
//   s/<id>/r/<n>-<rand>   ciphertext of revision n (unique key: never overwritten)
export const MAX_SHARE_BYTES = 5 * 1024 * 1024
export const MAX_SHARE_REVISIONS = 50
const SHARE_ID = /^[0-9a-f]{32}$/
const TOKEN = /^[0-9a-f]{64}$/
interface ShareRevision { n: number; key: string; createdAt: string; size: number }
interface ShareMeta { tokenHash: string; latest: number; latestHash: string; revoked: boolean; revisions: ShareRevision[] }

const sha256 = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
  .map(b => b.toString(16).padStart(2, '0')).join('')
const randomHex = (bytes: number) => [...crypto.getRandomValues(new Uint8Array(bytes))].map(b => b.toString(16).padStart(2, '0')).join('')
const publicMeta = (id: string, meta: ShareMeta) => ({
  id, latest: meta.latest, revoked: meta.revoked,
  revisions: meta.revisions.map(r => ({ n: r.n, createdAt: r.createdAt, size: r.size })).reverse(),
})

async function readMeta(bucket: R2BucketLike, id: string): Promise<{ meta: ShareMeta; etag?: string } | null> {
  const object = await bucket.get(`s/${id}/meta`)
  if (!object) return null
  return { meta: JSON.parse(new TextDecoder().decode(await object.arrayBuffer())) as ShareMeta, etag: object.etag }
}

async function handleShares(request: Request, bucket: R2BucketLike, path: string, now: () => number): Promise<Response> {
  const match = /^\/shares\/([0-9a-f]{32})(?:\/(latest|r\/(\d{1,6})))?$/.exec(path)
  if (!match || !SHARE_ID.test(match[1])) return reply({ error: 'INVALID_REQUEST' }, 400)
  const id = match[1]
  const sub = match[2]
  try {
    const found = await readMeta(bucket, id)
    // Anyone with the link can read: the content is encrypted with a key only the link carries.
    if (request.method === 'GET') {
      if (!found) return reply({ error: 'NOT_FOUND' }, 404)
      if (found.meta.revoked) return reply({ error: 'REVOKED' }, 410)
      if (!sub) return reply(publicMeta(id, found.meta))
      const n = sub === 'latest' ? found.meta.latest : Number(match[3])
      const revision = found.meta.revisions.find(r => r.n === n)
      if (!revision) return reply({ error: 'NOT_FOUND' }, 404)
      const object = await bucket.get(revision.key)
      if (!object) return reply({ error: 'NOT_FOUND' }, 404)
      return new Response(await object.arrayBuffer(), { headers: {
        'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-GTAR-Revision': String(n),
      } })
    }

    if (sub) return reply({ error: 'INVALID_REQUEST' }, 400)
    const token = request.headers.get('X-GTAR-Share-Token') ?? ''
    if (!TOKEN.test(token)) return reply({ error: 'INVALID_REQUEST' }, 400)
    const tokenHash = await sha256(token)
    if (found && found.meta.tokenHash !== tokenHash) return reply({ error: 'DENIED' }, 403)

    if (request.method === 'DELETE') {
      if (!found) return reply({ error: 'NOT_FOUND' }, 404)
      // Revoked links stop working at once; the encrypted revisions are deleted.
      const revoked: ShareMeta = { ...found.meta, revoked: true, revisions: [] }
      await bucket.put(`s/${id}/meta`, JSON.stringify(revoked))
      const keys = found.meta.revisions.map(r => r.key)
      if (keys.length) await bucket.delete(keys)
      return reply({ revoked: true })
    }

    if (request.method !== 'PUT') return reply({ error: 'INVALID_REQUEST' }, 400)
    if (found?.meta.revoked) return reply({ error: 'REVOKED' }, 410)
    const base = Number(request.headers.get('X-GTAR-Base-Revision') ?? 'NaN')
    const contentHash = request.headers.get('X-GTAR-Content-Hash') ?? ''
    if (!Number.isInteger(base) || base < 0 || !TOKEN.test(contentHash)) return reply({ error: 'INVALID_REQUEST' }, 400)
    const latest = found?.meta.latest ?? 0
    // Publishing is based on the revision the publisher last saw; anything newer is a collision.
    if (base !== latest) return reply({ error: 'CONFLICT', latest }, 409)
    if (found && found.meta.latestHash === contentHash) return reply({ id, revision: latest, unchanged: true })
    const declared = Number(request.headers.get('Content-Length') ?? '0')
    if (declared > MAX_SHARE_BYTES) return reply({ error: 'TOO_LARGE_OR_EMPTY', maxBytes: MAX_SHARE_BYTES }, 413)
    const data = await request.arrayBuffer()
    if (!data.byteLength || data.byteLength > MAX_SHARE_BYTES) return reply({ error: 'TOO_LARGE_OR_EMPTY', maxBytes: MAX_SHARE_BYTES }, 413)

    const n = latest + 1
    const key = `s/${id}/r/${n}-${randomHex(4)}`
    await bucket.put(key, data)
    const revisions = [...(found?.meta.revisions ?? []), { n, key, createdAt: new Date(now()).toISOString(), size: data.byteLength }]
    const dropped = revisions.slice(0, Math.max(0, revisions.length - MAX_SHARE_REVISIONS))
    const meta: ShareMeta = { tokenHash, latest: n, latestHash: contentHash, revoked: false, revisions: revisions.slice(dropped.length) }
    // The meta write is the commit point: it only succeeds if nobody published since we read it.
    const committed = await bucket.put(`s/${id}/meta`, JSON.stringify(meta), found?.etag ? { onlyIf: { etagMatches: found.etag } } : undefined)
    // A first publish has no etag to compare, so it reads back: whoever's revision is listed won.
    const current = committed === null || !found ? await readMeta(bucket, id) : null
    if (committed === null || (!found && !current?.meta.revisions.some(r => r.key === key))) {
      await bucket.delete(key)
      return reply({ error: 'CONFLICT', latest: current?.meta.latest ?? latest }, 409)
    }
    if (dropped.length) await bucket.delete(dropped.map(r => r.key))
    return reply({ id, revision: n, unchanged: false })
  } catch {
    return reply({ error: 'UNAVAILABLE' }, 503)
  }
}

export default { fetch: (request: Request, env: CloudBackupEnv) => handleCloudBackup(request, env) }
