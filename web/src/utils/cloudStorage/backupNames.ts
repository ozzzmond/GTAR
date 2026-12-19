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

/** The names stored in the cloud, or null when they cannot be read (old Worker, offline, wrong key). */
export async function readCloudNames(adapter: CloudStorageAdapter, vault: Vault, crypto: NamesCrypto): Promise<NameMap | null> {
  if (!adapter.names) return null
  try {
    const data = await adapter.names.get(vault.id)
    if (data === null) return {}
    return sanitizeNames(JSON.parse(await crypto.decrypt(vault, data)))
  } catch {
    return null
  }
}

/** Writes the names, keeping only backups that still exist. Returns false when the cloud could not be updated. */
export async function writeCloudNames(adapter: CloudStorageAdapter, vault: Vault, crypto: NamesCrypto, names: NameMap, liveIds: string[]): Promise<boolean> {
  if (!adapter.names) return false
  try {
    const kept = Object.fromEntries(Object.entries(sanitizeNames(names)).filter(([id]) => liveIds.includes(id)))
    await adapter.names.put(vault.id, await crypto.encrypt(vault, JSON.stringify(kept)))
    return true
  } catch {
    return false
  }
}

/**
 * Cloud names win over local ones for the same backup; names only this device has are kept and sent up.
 * `pushed` says whether the cloud was updated, `shared` whether the cloud could be read at all.
 */
export async function syncNames(adapter: CloudStorageAdapter, vault: Vault, crypto: NamesCrypto, local: NameMap, liveIds: string[]): Promise<{ names: NameMap; shared: boolean }> {
  const live = (map: NameMap) => Object.fromEntries(Object.entries(map).filter(([id]) => liveIds.includes(id)))
  const cloud = await readCloudNames(adapter, vault, crypto)
  if (cloud === null) return { names: live(local), shared: false }
  const merged = { ...live(sanitizeNames(local)), ...live(cloud) }
  const differs = JSON.stringify(Object.entries(merged).sort()) !== JSON.stringify(Object.entries(live(cloud)).sort())
  const shared = differs ? await writeCloudNames(adapter, vault, crypto, merged, liveIds) : true
  return { names: merged, shared }
}

/** Sets or clears one name, merging with what the cloud has now so another device's names are not lost. */
export async function renameInCloud(adapter: CloudStorageAdapter, vault: Vault, crypto: NamesCrypto, local: NameMap, id: string, name: string, liveIds: string[]): Promise<{ names: NameMap; shared: boolean }> {
  const cloud = await readCloudNames(adapter, vault, crypto)
  const base = { ...sanitizeNames(local), ...(cloud ?? {}) }
  const clean = cleanName(name)
  if (clean) base[id] = clean
  else delete base[id]
  const names = Object.fromEntries(Object.entries(base).filter(([key]) => liveIds.includes(key)))
  if (cloud === null) return { names, shared: false }
  return { names, shared: await writeCloudNames(adapter, vault, crypto, names, liveIds) }
}
