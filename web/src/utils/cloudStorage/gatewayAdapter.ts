import type { CloudStatus, CloudStorageAdapter } from './adapter'

export const CLOUD_BACKUP_API = '/cloudbackup-api'

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

/**
 * GTAR Worker gateway adapter (owner decision 2026-12-03: GTAR Worker + private R2 bucket).
 * The browser never holds storage credentials; the Worker owns the R2 binding.
 * Only loaded through a dynamic import after the user turns Cloud Backup on.
 */
export function createGatewayAdapter(fetchImpl: FetchLike = (input, init) => fetch(input, init)): CloudStorageAdapter {
  return {
    id: 'gtar-gateway',
    async status(): Promise<CloudStatus> {
      let response: Response
      try {
        response = await fetchImpl(`${CLOUD_BACKUP_API}/status`, { method: 'GET', headers: { Accept: 'application/json' }, cache: 'no-store' })
      } catch {
        return { state: 'UNAVAILABLE', reason: 'NETWORK' }
      }
      let body: unknown = null
      try { body = await response.json() } catch { /* non-JSON answer is handled below */ }
      const error = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined
      if (response.status === 503 && error === 'DISABLED') return { state: 'DISABLED' }
      if (response.ok && body && typeof body === 'object' && (body as { ready?: unknown }).ready === true) return { state: 'READY' }
      return { state: 'UNAVAILABLE', reason: `HTTP_${response.status}` }
    },
  }
}
