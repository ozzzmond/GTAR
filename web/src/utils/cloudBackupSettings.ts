import { useSyncExternalStore } from 'react'

declare const __GTAR_CLOUD_BACKUP_BUILD__: boolean | undefined

/**
 * #689 Cloud Backup gate. Two layers keep cloud work out of builds that must not have it:
 * - Build gate: only DEV/preview/local builds define __GTAR_CLOUD_BACKUP_BUILD__ as true.
 *   PROD (main/release) and GTAR1 builds get false, so the row is not rendered and no cloud
 *   module is ever imported there, whatever is stored on the device.
 * - User switch: off by default. While off, no cloud request, timer or module load happens.
 * Turning the switch off keeps stored cloud settings; forgetting them is a separate action.
 */
export const cloudBackupBuildEnabled: boolean = import.meta.env?.VITE_GTAR1_RELEASE === '1'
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

export function useCloudBackupEnabled(): boolean {
  return useSyncExternalStore(subscribe, () => isCloudBackupEnabled(), () => false)
}
