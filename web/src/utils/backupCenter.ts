/** #299: opens the Backup & Restore center (owned by the header) from anywhere, e.g. Stage Settings. */
export const OPEN_BACKUP_CENTER_EVENT = 'gtar-open-backup-center'
export function openBackupCenter() {
  window.dispatchEvent(new Event(OPEN_BACKUP_CENTER_EVENT))
}

/** #689: a backup from another source (Cloud Backup) handed to the center's own restore preview. */
export interface IncomingRestore { text: string; sourceLabel: string }
let incomingRestore: IncomingRestore | null = null

/**
 * Opens the Backup & Restore center with a backup already loaded, so it goes through exactly the same
 * checks, preview, Merge/Replace choice, safety snapshot and read-back verification as a backup file.
 * Nothing changes until the user confirms there.
 */
export function openBackupCenterWithRestore(restore: IncomingRestore) {
  incomingRestore = restore
  openBackupCenter()
}

/** The center takes the handed-over backup once; later openings start empty. */
export function takeIncomingRestore(): IncomingRestore | null {
  const restore = incomingRestore
  incomingRestore = null
  return restore
}
