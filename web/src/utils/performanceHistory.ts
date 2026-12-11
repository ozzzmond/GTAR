/**
 * #734 Performance history: an append-only, local-only record of setlists the user confirmed as performed.
 * Records are identified by a UUID, so merging two copies is a union by id and never double counts.
 * Voiding is a soft delete that stays final when copies are merged. No network code lives here.
 */
import type { ActiveSongState, WebSetlist } from '../types/gtar'
import { resolveSetlistSong, songIdentity } from './setlistSongs'
import { transposeContext } from './songKeySemantics'
import { generateUUID } from './uuid'

export const PERFORMANCE_HISTORY_KEY = 'gtar_performance_history_v1'
export const PERFORMANCE_SCHEMA = 1
export const MAX_PERFORMANCE_RECORDS = 5000

export interface PerformanceEntry {
  entryId: string
  songId: string
  title: string
  artist: string
  /** PERFORMANCE_KEY at the time of marking; null when no key is known. Never guessed. */
  performanceKey: string | null
  position: number
  status: 'played' | 'skipped'
}

export interface PerformanceRecord {
  id: string
  schema: number
  /** Local calendar date, YYYY-MM-DD. Year filters use this string only. */
  performedOn: string
  /** Audit only; never used by statistics. */
  recordedAt: string
  setlistId: string
  setlistName: string
  voidedAt?: string
  /** #765 Set when the date was corrected. The earlier dates stay in revisions so the real event is never lost. */
  editedAt?: string
  revisions?: PerformanceRevision[]
  entries: PerformanceEntry[]
}

/** The performedOn value that was replaced, and when it was replaced. */
export interface PerformanceRevision {
  performedOn: string
  editedAt: string
}

/** #765 Marker left behind by a permanent delete: only the id, so the record cannot return from a backup, merge or cloud restore. */
export interface PerformancePurge {
  id: string
  purgedAt: string
}

const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

export function localDateString(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function isValidPerformanceDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

function validEntry(value: unknown): value is PerformanceEntry {
  if (!value || typeof value !== 'object') return false
  const e = value as Record<string, unknown>
  return typeof e.entryId === 'string' && typeof e.songId === 'string' && typeof e.title === 'string' && typeof e.artist === 'string' &&
    (e.performanceKey === null || typeof e.performanceKey === 'string') &&
    Number.isSafeInteger(e.position) && (e.status === 'played' || e.status === 'skipped')
}

function validRevision(value: unknown): value is PerformanceRevision {
  if (!value || typeof value !== 'object') return false
  const r = value as Record<string, unknown>
  return isValidPerformanceDate(r.performedOn) && typeof r.editedAt === 'string'
}

export function isValidPerformancePurge(value: unknown): value is PerformancePurge {
  if (!value || typeof value !== 'object') return false
  const p = value as Record<string, unknown>
  return typeof p.id === 'string' && p.id.length > 0 && typeof p.purgedAt === 'string'
}

/** Keeps only well-formed deletion markers (one per id) and reports how many were rejected. */
export function sanitizePurges(input: unknown): { purges: PerformancePurge[]; rejected: number } {
  if (!Array.isArray(input)) return { purges: [], rejected: input === undefined ? 0 : 1 }
  const valid = input.filter(isValidPerformancePurge)
  return { purges: mergePurges([], valid), rejected: input.length - valid.length }
}

export function mergePurges(existing: PerformancePurge[], incoming: PerformancePurge[]): PerformancePurge[] {
  const byId = new Map<string, PerformancePurge>()
  for (const purge of [...existing, ...incoming]) {
    const prior = byId.get(purge.id)
    if (!prior || purge.purgedAt < prior.purgedAt) byId.set(purge.id, { id: purge.id, purgedAt: purge.purgedAt })
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id))
}

export function isValidPerformanceRecord(value: unknown): value is PerformanceRecord {
  if (!value || typeof value !== 'object') return false
  const r = value as Record<string, unknown>
  return typeof r.id === 'string' && r.id.length > 0 && r.schema === PERFORMANCE_SCHEMA && isValidPerformanceDate(r.performedOn) &&
    typeof r.recordedAt === 'string' && typeof r.setlistId === 'string' && typeof r.setlistName === 'string' &&
    (r.voidedAt === undefined || typeof r.voidedAt === 'string') &&
    (r.editedAt === undefined || typeof r.editedAt === 'string') && (r.revisions === undefined || (Array.isArray(r.revisions) && r.revisions.every(validRevision))) &&
    Array.isArray(r.entries) && r.entries.every(validEntry)
}

/** Keeps only well-formed records and reports how many were rejected. */
export function sanitizePerformances(input: unknown): { records: PerformanceRecord[]; rejected: number } {
  if (!Array.isArray(input)) return { records: [], rejected: input === undefined ? 0 : 1 }
  const records = input.filter(isValidPerformanceRecord)
  return { records, rejected: input.length - records.length }
}

function mergeRevisions(a: PerformanceRevision[] = [], b: PerformanceRevision[] = []): PerformanceRevision[] {
  const byKey = new Map<string, PerformanceRevision>()
  for (const r of [...a, ...b]) byKey.set(`${r.editedAt}|${r.performedOn}`, r)
  return [...byKey.values()].sort((x, y) => x.editedAt.localeCompare(y.editedAt) || x.performedOn.localeCompare(y.performedOn))
}

/**
 * Union by id. A void on either side wins (earliest void time kept), so a void is never undone by a merge.
 * For an edited date the later edit wins and the revision lists are joined, so no earlier date is lost.
 * Records named in `purged` are dropped (#765).
 */
export function mergePerformances(existing: PerformanceRecord[], incoming: PerformanceRecord[], purged: PerformancePurge[] = []): PerformanceRecord[] {
  const gone = new Set(purged.map(p => p.id))
  const byId = new Map<string, PerformanceRecord>()
  for (const record of [...existing, ...incoming]) {
    if (gone.has(record.id)) continue
    const prior = byId.get(record.id)
    if (!prior) { byId.set(record.id, record); continue }
    const voidedAt = [prior.voidedAt, record.voidedAt].filter((v): v is string => Boolean(v)).sort()[0]
    const winner = (record.editedAt ?? '') > (prior.editedAt ?? '') ? record : prior
    const revisions = mergeRevisions(prior.revisions, record.revisions)
    byId.set(record.id, { ...winner, ...(voidedAt ? { voidedAt } : {}), ...(revisions.length ? { revisions } : {}) })
  }
  return [...byId.values()].sort((a, b) => a.performedOn.localeCompare(b.performedOn) || a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id))
}

function getStorage(custom?: Storage | null): Storage | null {
  if (custom !== undefined) return custom
  return typeof localStorage !== 'undefined' ? localStorage : null
}

function readStored(store: Storage): { records: PerformanceRecord[]; purged: PerformancePurge[] } {
  try {
    const raw = store.getItem(PERFORMANCE_HISTORY_KEY)
    if (!raw) return { records: [], purged: [] }
    const parsed = JSON.parse(raw) as { records?: unknown; purged?: unknown }
    const purged = sanitizePurges(parsed?.purged).purges
    const gone = new Set(purged.map(p => p.id))
    return { records: sanitizePerformances(parsed?.records).records.filter(r => !gone.has(r.id)), purged }
  } catch { return { records: [], purged: [] } }
}

export function readPerformances(storage?: Storage | null): PerformanceRecord[] {
  const store = getStorage(storage)
  return store ? readStored(store).records : []
}

/** #765 Deletion markers, included in backups so a permanent delete also holds after a restore. */
export function readPerformancePurges(storage?: Storage | null): PerformancePurge[] {
  const store = getStorage(storage)
  return store ? readStored(store).purged : []
}

/** Read-merge-write so another tab's records are kept. Returns false when the write failed. */
export function writePerformances(records: PerformanceRecord[], storage?: Storage | null, purges: PerformancePurge[] = []): boolean {
  const store = getStorage(storage)
  if (!store) return false
  try {
    const stored = readStored(store)
    const purged = mergePurges(stored.purged, purges)
    const merged = mergePerformances(stored.records, records, purged)
    store.setItem(PERFORMANCE_HISTORY_KEY, JSON.stringify({ version: PERFORMANCE_SCHEMA, records: merged, purged }))
    return true
  } catch { return false }
}

export function addPerformance(record: PerformanceRecord, storage?: Storage | null): boolean {
  if (!isValidPerformanceRecord(record)) return false
  return writePerformances([record], storage)
}

export function voidPerformance(id: string, storage?: Storage | null, now: Date = new Date()): boolean {
  const record = readPerformances(storage).find(r => r.id === id)
  if (!record) return false
  if (record.voidedAt) return true
  return writePerformances([{ ...record, voidedAt: now.toISOString() }], storage)
}

/** #765 Permanent delete. Only a voided record can be deleted; the record data is removed and only its id is kept. */
export function purgePerformance(id: string, storage?: Storage | null, now: Date = new Date()): boolean {
  const record = readPerformances(storage).find(r => r.id === id)
  if (!record || !record.voidedAt) return false
  return writePerformances([], storage, [{ id, purgedAt: now.toISOString() }])
}

/** #765 Correct the date of an active record. The replaced date is kept in revisions. */
export function editPerformanceDate(id: string, performedOn: string, storage?: Storage | null, now: Date = new Date()): boolean {
  if (!isValidPerformanceDate(performedOn)) return false
  const record = readPerformances(storage).find(r => r.id === id)
  if (!record || record.voidedAt) return false
  if (record.performedOn === performedOn) return true
  const editedAt = now.toISOString()
  return writePerformances([{ ...record, performedOn, editedAt, revisions: [...(record.revisions ?? []), { performedOn: record.performedOn, editedAt }] }], storage)
}

export function activePerformances(records: PerformanceRecord[]): PerformanceRecord[] {
  return records.filter(r => !r.voidedAt)
}

/** An active record for the same setlist on the same date: used for the soft warning only. */
export function findSameDayPerformance(records: PerformanceRecord[], setlistId: string | number, performedOn: string): PerformanceRecord | undefined {
  return activePerformances(records).find(r => r.setlistId === String(setlistId) && r.performedOn === performedOn)
}

export interface PerformanceDraftEntry {
  entryId: string
  songId: string
  title: string
  artist: string
  performanceKey: string | null
  position: number
  /** False when the song could not be found in the library; such entries cannot be marked played. */
  resolved: boolean
}

/** The checklist the Mark as Performed sheet shows: one row per setlist entry, in setlist order. */
export function buildPerformanceDraft(setlist: WebSetlist, songs: ActiveSongState[]): PerformanceDraftEntry[] {
  return setlist.songs.map((ref, position) => {
    const song = resolveSetlistSong(ref, songs)
    const key = song && !song.isDeleted ? transposeContext(song, song.transposeOffset ?? 0).performanceKey : ''
    return {
      entryId: ref.entryId,
      songId: String(song?.id ?? ref.id),
      title: song?.title ?? ref.title,
      artist: song?.artist ?? ref.artist ?? '',
      performanceKey: key ? key : null,
      position,
      resolved: Boolean(song && !song.isDeleted),
    }
  })
}

export function buildPerformanceRecord(args: {
  setlist: Pick<WebSetlist, 'id' | 'name'>
  draft: PerformanceDraftEntry[]
  skippedEntryIds: ReadonlySet<string>
  performedOn: string
  id?: string
  now?: Date
}): PerformanceRecord {
  const { setlist, draft, skippedEntryIds, performedOn, id = generateUUID(), now = new Date() } = args
  return {
    id,
    schema: PERFORMANCE_SCHEMA,
    performedOn,
    recordedAt: now.toISOString(),
    setlistId: String(setlist.id),
    setlistName: setlist.name,
    entries: draft.map(({ resolved, ...entry }) => ({
      ...entry,
      status: resolved && !skippedEntryIds.has(entry.entryId) ? 'played' as const : 'skipped' as const,
    })),
  }
}

export interface PerformanceStats {
  sessions: number
  songsPerformed: number
  uniqueSongs: number
  /** Sorted by count (high first), then title, so output is deterministic. */
  songCounts: Array<{ songId: string; title: string; artist: string; count: number; lastPerformedOn: string }>
}

/** Pure: same records and year always give the same result. Voided records and skipped songs are never counted. */
export function computePerformanceStats(records: PerformanceRecord[], year?: number): PerformanceStats {
  const active = activePerformances(records).filter(r => year === undefined || r.performedOn.startsWith(`${year}-`))
  const counts = new Map<string, PerformanceStats['songCounts'][number]>()
  let songsPerformed = 0
  for (const record of active) for (const entry of record.entries) {
    if (entry.status !== 'played') continue
    songsPerformed++
    const identity = entry.songId || songIdentity(entry)
    const prior = counts.get(identity)
    if (!prior) counts.set(identity, { songId: entry.songId, title: entry.title, artist: entry.artist, count: 1, lastPerformedOn: record.performedOn })
    else { prior.count++; if (record.performedOn >= prior.lastPerformedOn) { prior.lastPerformedOn = record.performedOn; prior.title = entry.title; prior.artist = entry.artist } }
  }
  const songCounts = [...counts.values()].sort((a, b) => b.count - a.count || a.title.localeCompare(b.title) || a.songId.localeCompare(b.songId))
  return { sessions: active.length, songsPerformed, uniqueSongs: counts.size, songCounts }
}
