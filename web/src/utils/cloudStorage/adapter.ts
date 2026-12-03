/**
 * #689/#690 modular cloud storage. Each provider (GTAR Worker gateway first; S3-compatible,
 * WebDAV, Google Drive or OneDrive later) implements this interface. The app talks only to the
 * interface, so a provider can be added without touching Backup & Restore or setlist code.
 *
 * Foundation scope: availability only. Upload, latest/history download and setlist revision
 * methods are added to this interface by the PRs that implement them.
 */
export type CloudStatus =
  /** The cloud service is not set up on this deployment (no binding). Nothing else is attempted. */
  | { state: 'DISABLED' }
  /** The service answered and is ready. */
  | { state: 'READY' }
  /** The service could not be reached or answered unexpectedly. */
  | { state: 'UNAVAILABLE'; reason: string }

export interface CloudStorageAdapter {
  /** Stable provider id, e.g. "gtar-gateway". */
  readonly id: string
  /** One request that checks whether the provider can be used. Never retries or schedules work. */
  status(): Promise<CloudStatus>
}
