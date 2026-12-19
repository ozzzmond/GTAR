/**
 * #794 Cloud Backup Status: an on-demand, read-only check of whether the data loaded in this tab
 * equals the newest cloud backup. It never uploads, restores or overwrites anything.
 *
 * Both sides go through the same pipeline (verified backup JSON, then parseBackupJson, then
 * canonicalContent), so export time, app version and encryption never affect the result.
 * Anything that cannot be proven equal or different is UNVERIFIED, never MATCHED.
 */
import { cyrb53, stableStringify } from './contentHash'
import { buildVerifiedBackup, parseBackupJson, settingsFingerprint } from './jsonBackup'
import { inspectBackupSettingsV2 } from './backupSettings'
import { PERFORMANCE_HISTORY_KEY, sanitizePerformances, sanitizePurges } from './performanceHistory'
import { libraryRevision, loadedLibraryRevision, readPersistedLibrary } from './syncJournal'
import { flushLibraryStore } from './libraryStore'
import { GTAR_APP_VERSION, GTAR_DEV_VERSION, type ActiveSongState } from '../types/gtar'
import { isDevEnv } from './env'
import type { CloudBackupEntry } from './cloudStorage/adapter'

export type CloudBackupCheckState = 'MATCHED' | 'DIFFERENT' | 'UNVERIFIED' | 'NO_BACKUP'

export type UnverifiedReason =
  | 'PENDING_SAVE' | 'STALE_TAB' | 'LOCAL_READ_FAILED' | 'LOCAL_CHANGED'
  | 'CLOUD_READ_FAILED' | 'CLOUD_CHANGED' | 'CLOUD_BACKUP_UNREADABLE' | 'CLOUD_BACKUP_INVALID' | 'NOT_COMPARABLE'

export interface CloudBackupCheckResult {
  state: CloudBackupCheckState
  reason?: UnverifiedReason
  /** Upload time of the newest cloud backup that was compared. */
  latestAt?: string
  /** Id of the newest cloud backup that was compared. */
  latestId?: string
  checkedAt: number
  /** Only for DIFFERENT: which kinds of data are not the same. */
  differs?: DifferingPart[]
  /** Only for DIFFERENT: history is the only difference and this device has records the backup lacks (restore never removes history). */
  localHasExtraHistory?: boolean
  /** Identifies the local data and cloud identity this result is about; a change makes it stale. */
  token: string
}

export interface LocalSnapshot {
  json: string
  /** Fingerprint of everything local that a backup holds, for stale-result detection. */
  token: string
  revision: string | null
  loadedRevision: string | null
  /** Settings or history that could not be read; a backup built now would silently omit them. */
  unreadable: string[]
}

/** Strict read of performance history: a failed read must never look like "no history". */
function readPerformanceRaw(): string | null {
  if (typeof localStorage === 'undefined') throw new Error('NO_STORAGE')
  const raw = localStorage.getItem(PERFORMANCE_HISTORY_KEY)
  if (raw !== null) {
    // Valid JSON is not enough: the readers silently drop malformed records and markers, so a backup
    // built now would omit them. Any rejected entry means local history cannot be fully compared.
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('HISTORY_MALFORMED')
    const { records, purged } = parsed as { records?: unknown; purged?: unknown }
    if (sanitizePerformances(records).rejected || sanitizePurges(purged).rejected) throw new Error('HISTORY_MALFORMED')
  }
  return raw
}

/** Cheap fingerprint of local data a backup holds. Reads only; used to detect changes after a check. */
export function readLocalToken(): string {
  const revision = libraryRevision()
  const settings = inspectBackupSettingsV2()
  return `c53:${cyrb53(`${revision ?? ''}|${readPerformanceRaw() ?? ''}|${settingsFingerprint(settings.settings)}|${settings.unreadable.join(',')}`)}`
}

export function readLocalSnapshot(): LocalSnapshot {
  const unreadable: string[] = []
  try { readPerformanceRaw() } catch { unreadable.push('performance history') }
  const settings = inspectBackupSettingsV2()
  unreadable.push(...settings.unreadable)
  const library = readPersistedLibrary()
  if (!library) throw new Error('NO_LIBRARY')
  const revision = libraryRevision()
  const loadedRevision = loadedLibraryRevision()
  const backup = buildVerifiedBackup(library.songs as ActiveSongState[], library.setlists, isDevEnv ? GTAR_DEV_VERSION : GTAR_APP_VERSION, library.folders, library.tagColors)
  return { json: backup.json, token: readLocalToken(), revision, loadedRevision, unreadable }
}

type ParsedContent = ReturnType<typeof parseBackupJson>

/**
 * Meaningful content only. Excludes export metadata and lastOpenedAt (opening a song is not a change).
 * Array order is kept where order is meaningful (songs, setlists, folders); performance records and
 * purge markers are unordered sets, so they are sorted by id.
 */
export function canonicalParts(parsed: ParsedContent): Record<DifferingPart, string> {
  const byId = <T extends { id: string }>(items: T[] | undefined) => [...(items ?? [])].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  return {
    songs: stableStringify(parsed.songs.map(song => { const { lastOpenedAt: _opened, ...rest } = song; void _opened; return rest })),
    setlists: stableStringify(parsed.setlists),
    folders: stableStringify({ folders: parsed.folders ?? [], tagColors: parsed.tagColors ?? {} }),
    settings: stableStringify(parsed.settings),
    history: stableStringify({ performances: byId(parsed.performances), performancePurges: byId(parsed.performancePurges) }),
  }
}

export function canonicalContent(parsed: ParsedContent): string {
  return stableStringify(canonicalParts(parsed))
}

/** Which kinds of data differ, in plain words, so a DIFFERENT result can be understood. */
export const DIFFERING_PARTS = ['songs', 'setlists', 'folders', 'settings', 'history'] as const
export type DifferingPart = typeof DIFFERING_PARTS[number]
export function differingParts(a: ParsedContent, b: ParsedContent): DifferingPart[] {
  const left = canonicalParts(a)
  const right = canonicalParts(b)
  return DIFFERING_PARTS.filter(part => left[part] !== right[part])
}

/** Canonical content of a backup JSON, or null when it is invalid or does not normalize the same way twice. */
export function canonicalFromJson(json: string): { content: string } | { error: 'INVALID' | 'NOT_COMPARABLE' } {
  const first = parseBackupJson(json, { mode: 'replace' })
  if (!first.isValid || first.isSingleSetlist) return { error: 'INVALID' }
  const content = canonicalContent(first)
  // Legacy backups without ids get random ones on every parse; that cannot be compared safely.
  if (canonicalContent(parseBackupJson(json, { mode: 'replace' })) !== content) return { error: 'NOT_COMPARABLE' }
  return { content }
}

export interface CloudBackupCheckDeps {
  flush: () => Promise<void>
  readLocal: () => LocalSnapshot
  listBackups: () => Promise<CloudBackupEntry[]>
  /** Downloads and decrypts one backup; null when it no longer exists. */
  readBackup: (id: string) => Promise<string | null>
}

const defaultFlush = () => flushLibraryStore()

export async function checkCloudBackupStatus(deps: Omit<CloudBackupCheckDeps, 'flush'> & { flush?: CloudBackupCheckDeps['flush'] }, now: () => number = Date.now): Promise<CloudBackupCheckResult> {
  const flush = deps.flush ?? defaultFlush
  let token = ''
  const info: { latestAt?: string; latestId?: string } = {}
  const done = (state: CloudBackupCheckState, reason?: UnverifiedReason): CloudBackupCheckResult => ({
    state, ...(reason ? { reason } : {}), ...info, checkedAt: now(), token,
  })
  const unverified = (reason: UnverifiedReason) => done('UNVERIFIED', reason)

  try { await flush() } catch { return unverified('PENDING_SAVE') }

  let before: LocalSnapshot
  try { before = deps.readLocal() } catch { return unverified('LOCAL_READ_FAILED') }
  token = before.token
  if (before.revision !== before.loadedRevision) return unverified('STALE_TAB')
  if (before.unreadable.length) return unverified('LOCAL_READ_FAILED')

  let listed: CloudBackupEntry[]
  try { listed = await deps.listBackups() } catch { return unverified('CLOUD_READ_FAILED') }
  if (listed.length === 0) return done('NO_BACKUP')
  const newest = listed[0]
  info.latestAt = newest.createdAt
  info.latestId = newest.id

  let cloudJson: string | null
  try { cloudJson = await deps.readBackup(newest.id) } catch { return unverified('CLOUD_BACKUP_UNREADABLE') }
  if (cloudJson === null) return unverified('CLOUD_CHANGED')

  // Another device may have uploaded while this one was read: the identity must still be the same.
  let again: CloudBackupEntry[]
  try { again = await deps.listBackups() } catch { return unverified('CLOUD_READ_FAILED') }
  if (again[0]?.id !== newest.id) return unverified('CLOUD_CHANGED')

  // Local data must not have moved while the cloud was read.
  let after: LocalSnapshot
  try { after = deps.readLocal() } catch { return unverified('LOCAL_READ_FAILED') }
  if (after.token !== before.token || after.revision !== before.revision || after.unreadable.length) return unverified('LOCAL_CHANGED')

  const local = canonicalFromJson(before.json)
  if ('error' in local) return unverified('NOT_COMPARABLE')
  const cloud = canonicalFromJson(cloudJson)
  if ('error' in cloud) return unverified(cloud.error === 'INVALID' ? 'CLOUD_BACKUP_INVALID' : 'NOT_COMPARABLE')
  if (local.content === cloud.content) return done('MATCHED')
  const result = done('DIFFERENT')
  try {
    const localParsed = parseBackupJson(before.json, { mode: 'replace' })
    const cloudParsed = parseBackupJson(cloudJson, { mode: 'replace' })
    const parts = differingParts(localParsed, cloudParsed)
    if (parts.length) result.differs = parts
    // #825 Restore only adds performance history, never removes it, so history written after a backup stays
    // after a Replace. Say so, instead of leaving a Different that looks like a failed restore.
    if (parts.length === 1 && parts[0] === 'history') {
      const localIds = new Set((localParsed.performances ?? []).map(r => r.id))
      const cloudIds = new Set((cloudParsed.performances ?? []).map(r => r.id))
      const extra = [...localIds].some(id => !cloudIds.has(id))
      const missing = [...cloudIds].some(id => !localIds.has(id))
      if (extra && !missing && stableStringify(localParsed.performancePurges ?? []) === stableStringify(cloudParsed.performancePurges ?? [])) result.localHasExtraHistory = true
    }
  } catch { /* the explanation is optional */ }
  return result
}
