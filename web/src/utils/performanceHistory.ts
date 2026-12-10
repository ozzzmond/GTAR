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
  entries: PerformanceEntry[]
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

export function isValidPerformanceRecord(value: unknown): value is PerformanceRecord {
  if (!value || typeof value !== 'object') return false
  const r = value as Record<string, unknown>
  return typeof r.id === 'string' && r.id.length > 0 && r.schema === PERFORMANCE_SCHEMA && isValidPerformanceDate(r.performedOn) &&
    typeof r.recordedAt === 'string' && typeof r.setlistId === 'string' && typeof r.setlistName === 'string' &&
    (r.voidedAt === undefined || typeof r.voidedAt === 'string') && Array.isArray(r.entries) && r.entries.every(validEntry)
}

/** Keeps only well-formed records and reports how many were rejected. */
export function sanitizePerformances(input: unknown): { records: PerformanceRecord[]; rejected: number } {
  if (!Array.isArray(input)) return { records: [], rejected: input === undefined ? 0 : 1 }
  const records = input.filter(isValidPerformanceRecord)
  return { records, rejected: input.length - records.length }
}

/** Union by id. A void on either side wins (earliest void time kept), so a void is never undone by a merge. */
export function mergePerformances(existing: PerformanceRecord[], incoming: PerformanceRecord[]): PerformanceRecord[] {
  const byId = new Map<string, PerformanceRecord>()
  for (const record of [...existing, ...incoming]) {
    const prior = byId.get(record.id)
    if (!prior) { byId.set(record.id, record); continue }
    const voidedAt = [prior.voidedAt, record.voidedAt].filter((v): v is string => Boolean(v)).sort()[0]
    byId.set(record.id, voidedAt ? { ...prior, voidedAt } : prior)
  }
  return [...byId.values()].sort((a, b) => a.performedOn.localeCompare(b.performedOn) || a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id))
}

function getStorage(custom?: Storage | null): Storage | null {
  if (custom !== undefined) return custom
  return typeof localStorage !== 'undefined' ? localStorage : null
}

export function readPerformances(storage?: Storage | null): PerformanceRecord[] {
  const store = getStorage(storage)
  if (!store) return []
  try {
    const raw = store.getItem(PERFORMANCE_HISTORY_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as { records?: unknown }
    return sanitizePerformances(parsed?.records).records
  } catch { return [] }
}

/** Read-merge-write so another tab's records are kept. Returns false when the write failed. */
export function writePerformances(records: PerformanceRecord[], storage?: Storage | null): boolean {
  const store = getStorage(storage)
  if (!store) return false
  try {
    const merged = mergePerformances(readPerformances(store), records)
    store.setItem(PERFORMANCE_HISTORY_KEY, JSON.stringify({ version: PERFORMANCE_SCHEMA, records: merged }))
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
