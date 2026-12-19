import { useSyncExternalStore } from 'react'

declare const __GTAR_CLOUD_BACKUP_BUILD__: boolean | undefined

/**
 * #689 Cloud Backup gate. Two layers keep cloud work out of builds that must not have it:
 * - Build gate: __GTAR_CLOUD_BACKUP_BUILD__ (#716: on for DEV, previews, GTAR PROD and GTAR1
 *   Production; a build can opt out with VITE_CLOUD_BACKUP=false). The GTAR1 Demo build is never
 *   enabled: it shows a cosmetic "Not set up" row instead and never loads a cloud module.
 * - User switch: off by default. While off, no cloud request, timer or module load happens.
 * Where a deployment has no Worker binding the gateway answers DISABLED ("Not set up").
 * Turning the switch off keeps stored cloud settings; forgetting them is a separate action.
 */
export const cloudBackupDemoPlaceholder: boolean = import.meta.env?.VITE_GTAR1_DEMO === '1'

export const cloudBackupBuildEnabled: boolean = cloudBackupDemoPlaceholder
  ? false
  : typeof __GTAR_CLOUD_BACKUP_BUILD__ !== 'undefined' && Boolean(__GTAR_CLOUD_BACKUP_BUILD__)

export const CLOUD_BACKUP_KEY = 'gtar_cloud_backup'
export const CLOUD_BACKUP_CHANGED = 'gtar-cloud-backup-changed'

type Reader = Pick<Storage, 'getItem'>
type Writer = Pick<Storage, 'setItem'>

export function isCloudBackupEnabled(storage: Reader | null = safeStorage(), buildEnabled = cloudBackupBuildEnabled): boolean {
  if (!buildEnabled) return false
  try {
    return storage?.getItem(CLOUD_BACKUP_KEY) === '1'
  } catch {
    return false
  }
}

export function setCloudBackupEnabled(enabled: boolean, storage: Writer | null = safeStorage()): void {
  try {
    storage?.setItem(CLOUD_BACKUP_KEY, enabled ? '1' : '0')
  } catch {
    /* Storage can be unavailable; the choice then applies to this page view only. */
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CLOUD_BACKUP_CHANGED))
}

function safeStorage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

function subscribe(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener(CLOUD_BACKUP_CHANGED, listener)
  window.addEventListener('storage', listener)
  return () => {
    window.removeEventListener(CLOUD_BACKUP_CHANGED, listener)
    window.removeEventListener('storage', listener)
  }
}

// Recovery code: kept on this device only, never in backup files (settings backups use an allowlist).
export const CLOUD_BACKUP_CODE_KEY = 'gtar_cloud_backup_code'

export function readRecoveryCode(storage: Reader | null = safeStorage()): string | null {
  try { return storage?.getItem(CLOUD_BACKUP_CODE_KEY) || null } catch { return null }
}

/** False when this device could not save it. */
export function saveRecoveryCode(code: string, storage: Writer | null = safeStorage()): boolean {
  try { storage?.setItem(CLOUD_BACKUP_CODE_KEY, code); return Boolean(storage) } catch { return false }
}

/** Separate, explicit action: turning Cloud Backup off keeps the code. Cloud data is not touched. */
export function forgetRecoveryCode(storage: Pick<Storage, 'removeItem'> | null = safeStorage()): void {
  try { storage?.removeItem(CLOUD_BACKUP_CODE_KEY) } catch { /* nothing stored */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CLOUD_BACKUP_CHANGED))
}

// #773 passkey: only the hash of the credential id (public) is kept, to show and remove the setup.
// Never the recovery code or any secret. A fresh browser needs none of this to unlock.
export const CLOUD_BACKUP_PASSKEY_KEY = 'gtar_cloud_backup_passkey'

export function readPasskeyHash(storage: Reader | null = safeStorage()): string | null {
  try { return storage?.getItem(CLOUD_BACKUP_PASSKEY_KEY) || null } catch { return null }
}

export function savePasskeyHash(hash: string, storage: Writer | null = safeStorage()): void {
  try { storage?.setItem(CLOUD_BACKUP_PASSKEY_KEY, hash) } catch { /* optional hint only */ }
}

export function forgetPasskeyHash(storage: Pick<Storage, 'removeItem'> | null = safeStorage()): void {
  try { storage?.removeItem(CLOUD_BACKUP_PASSKEY_KEY) } catch { /* nothing stored */ }
}

export function useCloudBackupEnabled(): boolean {
  return useSyncExternalStore(subscribe, () => isCloudBackupEnabled(), () => false)
}

// #825 optional custom names for saved cloud backups. Kept on this device only (a name is a label, not
// backup content, so it never affects Check Backup Status), keyed by backup id.
export const CLOUD_BACKUP_NAMES_KEY = 'gtar_cloud_backup_names'
export const CLOUD_BACKUP_NAME_MAX = 60

export function readBackupNames(storage: Reader | null = safeStorage()): Record<string, string> {
  try {
    const parsed = JSON.parse(storage?.getItem(CLOUD_BACKUP_NAMES_KEY) ?? '{}') as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim() !== ''))
  } catch { return {} }
}

/** An empty name removes the label. Returns the saved names. */
export function saveBackupName(id: string, name: string, storage: (Reader & Writer) | null = safeStorage()): Record<string, string> {
  const names = readBackupNames(storage)
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, CLOUD_BACKUP_NAME_MAX)
  if (clean) names[id] = clean
  else delete names[id]
  try { storage?.setItem(CLOUD_BACKUP_NAMES_KEY, JSON.stringify(names)) } catch { /* label only */ }
  return names
}

/** Drops labels of backups that no longer exist in the list. */
export function pruneBackupNames(liveIds: string[], storage: (Reader & Writer) | null = safeStorage()): Record<string, string> {
  const names = readBackupNames(storage)
  const keep = Object.fromEntries(Object.entries(names).filter(([id]) => liveIds.includes(id)))
  if (Object.keys(keep).length !== Object.keys(names).length) {
    try { storage?.setItem(CLOUD_BACKUP_NAMES_KEY, JSON.stringify(keep)) } catch { /* label only */ }
  }
  return keep
}

/** Replaces all labels (after syncing with the cloud). */
export function replaceBackupNames(names: Record<string, string>, storage: Writer | null = safeStorage()): Record<string, string> {
  try { storage?.setItem(CLOUD_BACKUP_NAMES_KEY, JSON.stringify(names)) } catch { /* label only */ }
  return names
}
