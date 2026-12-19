import { CloudStorageError, type CloudBackupEntry, type CloudStatus, type CloudStorageAdapter } from './adapter'

export const CLOUD_BACKUP_API = '/cloudbackup-api'

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

const BACKUP_ID = /^(latest|[0-9a-z]{9}-[0-9a-f]{8})$/

async function errorCode(response: Response): Promise<string> {
  try {
    const body = await response.json() as { error?: unknown }
    if (typeof body?.error === 'string') return body.error
  } catch { /* non-JSON answer */ }
  return `HTTP_${response.status}`
}

/**
 * GTAR Worker gateway adapter (owner decision 2026-12-03: GTAR Worker + private R2 bucket).
 * The browser never holds storage credentials; the Worker owns the R2 binding.
 * Only loaded through a dynamic import after the user turns Cloud Backup on.
 */
export function createGatewayAdapter(fetchImpl: FetchLike = (input, init) => fetch(input, init)): CloudStorageAdapter {
  const call = async (path: string, init: RequestInit): Promise<Response> => {
    try {
      // same-origin: Cloudflare Access (DEV and previews) needs its cookie to let the request through.
      // The Pages function drops Cookie before the Worker, which refuses any request that still has one.
      return await fetchImpl(`${CLOUD_BACKUP_API}${path}`, { cache: 'no-store', credentials: 'same-origin', ...init })
    } catch {
      throw new CloudStorageError('NETWORK')
    }
  }
  const vaultHeaders = (vaultId: string, extra: Record<string, string> = {}) => ({ 'X-GTAR-Vault': vaultId, ...extra })

  const passkeyPath = (hash: string) => {
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new CloudStorageError('INVALID_REQUEST')
    return `/passkeys/${hash}`
  }

  return {
    id: 'gtar-gateway',
    passkeys: {
      async put(hash, vaultId, wrapped) {
        const response = await call(passkeyPath(hash), { method: 'PUT', headers: vaultHeaders(vaultId, { 'Content-Type': 'application/octet-stream' }), body: wrapped as BodyInit })
        if (!response.ok) throw new CloudStorageError(await errorCode(response))
      },
      async get(hash) {
        const response = await call(passkeyPath(hash), { method: 'GET' })
        if (response.status === 404) return null
        if (!response.ok) throw new CloudStorageError(await errorCode(response))
        return response.arrayBuffer()
      },
      async remove(hash, vaultId) {
        const response = await call(passkeyPath(hash), { method: 'DELETE', headers: vaultHeaders(vaultId) })
        if (!response.ok) throw new CloudStorageError(await errorCode(response))
      },
    },
    names: {
      async get(vaultId) {
        const response = await call('/backup-names', { method: 'GET', headers: vaultHeaders(vaultId) })
        if (response.status === 404) return null
        if (!response.ok) throw new CloudStorageError(await errorCode(response))
        return response.arrayBuffer()
      },
      async put(vaultId, data) {
        const response = await call('/backup-names', { method: 'PUT', headers: vaultHeaders(vaultId, { 'Content-Type': 'application/octet-stream' }), body: data as BodyInit })
        if (!response.ok) throw new CloudStorageError(await errorCode(response))
      },
    },
    async status(): Promise<CloudStatus> {
      let response: Response
      try {
        response = await fetchImpl(`${CLOUD_BACKUP_API}/status`, { cache: 'no-store', credentials: 'same-origin', method: 'GET', headers: { Accept: 'application/json' } })
      } catch (error) {
        // A sign-in redirect to another site (Cloudflare Access) also lands here as a TypeError.
        return { state: 'UNAVAILABLE', reason: `NETWORK:${error instanceof Error ? error.name : 'unknown'}` }
      }
      let body: unknown = null
      try { body = await response.json() } catch { /* non-JSON answer is handled below */ }
      const error = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined
      if (response.status === 503 && error === 'DISABLED') return { state: 'DISABLED' }
      if (response.ok && body && typeof body === 'object' && (body as { ready?: unknown }).ready === true) return { state: 'READY' }
      const type = (response.headers.get('Content-Type') ?? 'none').split(';')[0]
      return { state: 'UNAVAILABLE', reason: `HTTP_${response.status}${response.redirected ? ':REDIRECTED' : ''}:${type}` }
    },
    async upload(vaultId, data) {
      const response = await call('/backups', {
        method: 'PUT',
        headers: vaultHeaders(vaultId, { 'Content-Type': 'application/octet-stream' }),
        body: data as BodyInit,
      })
      if (!response.ok) throw new CloudStorageError(await errorCode(response))
      const body = await response.json() as { id?: unknown; size?: unknown }
      if (typeof body.id !== 'string' || typeof body.size !== 'number') throw new CloudStorageError('INVALID_RESPONSE')
      return { id: body.id, size: body.size }
    },
    async list(vaultId) {
      const response = await call('/backups', { method: 'GET', headers: vaultHeaders(vaultId, { Accept: 'application/json' }) })
      if (!response.ok) throw new CloudStorageError(await errorCode(response))
      const body = await response.json() as { backups?: unknown }
      if (!Array.isArray(body.backups)) throw new CloudStorageError('INVALID_RESPONSE')
      return body.backups.filter((b): b is CloudBackupEntry =>
        !!b && typeof b.id === 'string' && typeof b.createdAt === 'string' && typeof b.size === 'number')
    },
    async download(vaultId, backupId) {
      if (!BACKUP_ID.test(backupId)) throw new CloudStorageError('INVALID_REQUEST')
      const response = await call(`/backups/${backupId}`, { method: 'GET', headers: vaultHeaders(vaultId) })
      if (response.status === 404) return null
      if (!response.ok) throw new CloudStorageError(await errorCode(response))
      return response.arrayBuffer()
    },
  }
}
