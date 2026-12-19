/**
 * #825 custom backup names shared across devices. One small blob per vault, encrypted on the device
 * with the same vault key as a backup, so the Worker and bucket only hold ciphertext. A name is only a
 * label: it is never part of a backup and never affects Check Backup Status. Everything here is
 * best-effort; when the Worker has no names route yet, names simply stay on this device.
 */
import type { CloudStorageAdapter } from './adapter'
import type { Vault } from './vault'

export const NAME_MAX = 60
export const MAX_NAMES = 200

export interface NamesCrypto {
  encrypt(vault: Vault, json: string): Promise<Uint8Array>
  decrypt(vault: Vault, data: ArrayBuffer | Uint8Array): Promise<string>
}

export type NameMap = Record<string, string>

export function cleanName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX)
}

/** Keeps only well-formed entries so a damaged or hostile blob cannot inject anything else. */
export function sanitizeNames(input: unknown): NameMap {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {}
  const out: NameMap = {}
  for (const [id, value] of Object.entries(input as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_NAMES) break
    if (typeof value !== 'string') continue
    const name = cleanName(value)
    if (name) out[id] = name
  }
  return out
}

const reasonOf = (error: unknown): string => {
  if (error && typeof error === 'object' && 'code' in error && typeof (error as { code: unknown }).code === 'string') return (error as { code: string }).code
  return error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'UNKNOWN'
}

/** Like readCloudNames, but says why the names could not be read. */
async function tryReadNames(adapter: CloudStorageAdapter, vault: Vault, crypto: NamesCrypto): Promise<{ names: NameMap | null; reason?: string }> {
  if (!adapter.names) return { names: null, reason: 'NO_NAMES_SUPPORT' }
  let data: ArrayBuffer | null
  try { data = await adapter.names.get(vault.id) } catch (error) { return { names: null, reason: `READ_${reasonOf(error)}` } }
  if (data === null) return { names: {} }
  try { return { names: sanitizeNames(JSON.parse(await crypto.decrypt(vault, data))) } } catch (error) { return { names: null, reason: `OPEN_${reasonOf(error)}` } }
}

/** The names stored in the cloud, or null when they cannot be read (old Worker, offline, wrong key). */
export async function readCloudNames(adapter: CloudStorageAdapter, vault: Vault, crypto: NamesCrypto): Promise<NameMap | null> {
  return (await tryReadNames(adapter, vault, crypto)).names
}

async function tryWriteNames(adapter: CloudStorageAdapter, vault: Vault, crypto: NamesCrypto, names: NameMap, liveIds: string[]): Promise<{ ok: boolean; reason?: string }> {
  if (!adapter.names) return { ok: false, reason: 'NO_NAMES_SUPPORT' }
  try {
    const kept = Object.fromEntries(Object.entries(sanitizeNames(names)).filter(([id]) => liveIds.includes(id)))
    await adapter.names.put(vault.id, await crypto.encrypt(vault, JSON.stringify(kept)))
    return { ok: true }
  } catch (error) {
    return { ok: false, reason: `WRITE_${reasonOf(error)}` }
  }
}

/** Writes the names, keeping only backups that still exist. Returns false when the cloud could not be updated. */
export async function writeCloudNames(adapter: CloudStorageAdapter, vault: Vault, crypto: NamesCrypto, names: NameMap, liveIds: string[]): Promise<boolean> {
  return (await tryWriteNames(adapter, vault, crypto, names, liveIds)).ok
}

/**
 * Cloud names win over local ones for the same backup; names only this device has are kept and sent up.
 * `pushed` says whether the cloud was updated, `shared` whether the cloud could be read at all.
 */
export async function syncNames(adapter: CloudStorageAdapter, vault: Vault, crypto: NamesCrypto, local: NameMap, liveIds: string[]): Promise<{ names: NameMap; shared: boolean; reason?: string }> {
  const live = (map: NameMap) => Object.fromEntries(Object.entries(map).filter(([id]) => liveIds.includes(id)))
  const read = await tryReadNames(adapter, vault, crypto)
  const cloud = read.names
  if (cloud === null) return { names: live(local), shared: false, reason: read.reason }
  const merged = { ...live(sanitizeNames(local)), ...live(cloud) }
  const differs = JSON.stringify(Object.entries(merged).sort()) !== JSON.stringify(Object.entries(live(cloud)).sort())
  if (!differs) return { names: merged, shared: true }
  const written = await tryWriteNames(adapter, vault, crypto, merged, liveIds)
  return { names: merged, shared: written.ok, ...(written.ok ? {} : { reason: written.reason }) }
}

/** Sets or clears one name, merging with what the cloud has now so another device's names are not lost. */
export async function renameInCloud(adapter: CloudStorageAdapter, vault: Vault, crypto: NamesCrypto, local: NameMap, id: string, name: string, liveIds: string[]): Promise<{ names: NameMap; shared: boolean; reason?: string }> {
  const read = await tryReadNames(adapter, vault, crypto)
  const cloud = read.names
  const base = { ...sanitizeNames(local), ...(cloud ?? {}) }
  const clean = cleanName(name)
  if (clean) base[id] = clean
  else delete base[id]
  const names = Object.fromEntries(Object.entries(base).filter(([key]) => liveIds.includes(key)))
  if (cloud === null) return { names, shared: false, reason: read.reason }
  const written = await tryWriteNames(adapter, vault, crypto, names, liveIds)
  return { names, shared: written.ok, ...(written.ok ? {} : { reason: written.reason }) }
}
