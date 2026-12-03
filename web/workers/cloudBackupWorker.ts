/**
 * #689 Cloud Backup Worker (owner decision 2026-12-03: GTAR Worker + private R2 bucket).
 *
 * The browser encrypts every backup with a key derived from the user's recovery code before upload,
 * so this Worker and the bucket only ever hold ciphertext. A vault is addressed by an id that is also
 * derived from the recovery code; the code itself never leaves the device.
 *
 * Layout per vault: v/<vault>/h/<backupId> (bounded history) and v/<vault>/latest (copy of the newest).
 * The newest copy is replaced only after its history object is stored, so a failed upload keeps the
 * last known-good backup. Without CLOUDBACKUP_MODE=enabled, a bucket and an origin, every request
 * answers 503 DISABLED.
 */

interface R2ObjectLike { key: string; size: number; uploaded: Date; customMetadata?: Record<string, string> }
interface R2BodyLike extends R2ObjectLike { arrayBuffer(): Promise<ArrayBuffer> }
interface R2BucketLike {
  put(key: string, value: ArrayBuffer, options?: { customMetadata?: Record<string, string> }): Promise<unknown>
  get(key: string): Promise<R2BodyLike | null>
  list(options: { prefix: string; cursor?: string; limit?: number }): Promise<{ objects: R2ObjectLike[]; truncated: boolean; cursor?: string }>
  delete(keys: string | string[]): Promise<void>
}
export interface CloudBackupEnv {
  CLOUDBACKUP_MODE?: string
  CLOUDBACKUP_ORIGIN?: string
  CLOUDBACKUP_HISTORY?: string
  CLOUDBACKUP_BUCKET?: R2BucketLike
}

export const MAX_BACKUP_BYTES = 25 * 1024 * 1024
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
  // Browsers omit Origin on same-origin GETs, so only a present, foreign Origin is refused here; the
  // vault id (derived from the recovery code) is what grants access, and a PUT always carries Origin.
  if (origin !== null && !originAllowed(origin, env.CLOUDBACKUP_ORIGIN)) return reply({ error: 'DENIED' }, 403)
  if (request.method !== 'GET' && origin === null) return reply({ error: 'DENIED' }, 403)
  if (request.headers.get('Sec-Fetch-Site') === 'cross-site') return reply({ error: 'DENIED' }, 403)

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

export default { fetch: (request: Request, env: CloudBackupEnv) => handleCloudBackup(request, env) }
