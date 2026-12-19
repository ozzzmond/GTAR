/**
 * #689/#690 modular cloud storage. Each provider (GTAR Worker gateway first; S3-compatible,
 * WebDAV, Google Drive or OneDrive later) implements this interface. The app talks only to the
 * interface, so a provider can be added without touching Backup & Restore or setlist code.
 * Adapters move opaque (already encrypted) bytes; they never see a recovery code or plain backup.
 */
export type CloudStatus =
  /** The cloud service is not set up on this deployment (no binding). Nothing else is attempted. */
  | { state: 'DISABLED' }
  /** The service answered and is ready. */
  | { state: 'READY' }
  /** The service could not be reached or answered unexpectedly. */
  | { state: 'UNAVAILABLE'; reason: string }

export interface CloudBackupEntry { id: string; createdAt: string; size: number }

export class CloudStorageError extends Error {
  readonly code: string
  constructor(code: string) { super(code); this.code = code }
}

/** #773 optional passkey unlock store: only ciphertext, addressed by the hash of the credential id. */
export interface CloudPasskeyStore {
  put(credentialHash: string, vaultId: string, wrapped: Uint8Array): Promise<void>
  /** Null when no such passkey was stored. */
  get(credentialHash: string): Promise<ArrayBuffer | null>
  remove(credentialHash: string, vaultId: string): Promise<void>
}

/** #825 optional encrypted blob of custom backup names, one per vault. */
export interface CloudBackupNamesStore {
  /** Null when no names were stored yet. */
  get(vaultId: string): Promise<ArrayBuffer | null>
  put(vaultId: string, data: Uint8Array): Promise<void>
}

export interface CloudStorageAdapter {
  /** Stable provider id, e.g. "gtar-gateway". */
  readonly id: string
  /** One request that checks whether the provider can be used. Never retries or schedules work. */
  status(): Promise<CloudStatus>
  /** Stores a new newest backup; older ones beyond the provider's history limit are removed. */
  upload(vaultId: string, data: Uint8Array): Promise<{ id: string; size: number }>
  /** Newest first. */
  list(vaultId: string): Promise<CloudBackupEntry[]>
  /** "latest" or a history id. Null when there is no such backup. */
  download(vaultId: string, backupId: string): Promise<ArrayBuffer | null>
  /** #773 optional; a provider without it simply offers no passkey unlock. */
  readonly passkeys?: CloudPasskeyStore
  /** #825 optional; without it custom backup names stay on this device. */
  readonly names?: CloudBackupNamesStore
}
