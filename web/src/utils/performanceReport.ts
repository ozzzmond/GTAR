/** #734 Song report and recap: what was performed, by year and month, from confirmed performance records. Pure and deterministic. */
import { activePerformances, type PerformanceRecord } from './performanceHistory'

export interface SongReportRow {
  /** Song id when known, otherwise lower-cased title and artist. */
  key: string
  title: string
  artist: string
  /** Times performed in the chosen period. */
  count: number
  /** Latest performance date in the chosen period. */
  lastPerformedOn: string
}

export interface MonthSummary {
  month: number
  sessions: number
  songsPerformed: number
  /** Songs performed that month, most often first. */
  songs: SongReportRow[]
}

export interface ReportHighlights {
  topSongs: SongReportRow[]
  /** Most used PERFORMANCE_KEY; ties go to the key that sorts first. */
  favoriteKey: string | null
  /** Month with the most songs performed (year view only); ties go to the earlier month. */
  mostActiveMonth: number | null
  /** Songs whose first-ever performance falls in this period. */
  newSongs: SongReportRow[]
}

export interface SongReport {
  rows: SongReportRow[]
  /** Years that have performances, newest first. */
  years: number[]
  sessions: number
  songsPerformed: number
  highlights: ReportHighlights
  /** One entry per month that has performances, when a whole year is chosen. */
  months: MonthSummary[]
}

/** True when a local date (YYYY-MM-DD) falls in the period: all time, a year, a quarter (1 to 4) of a year, or one month of a year. */
export function dateInPeriod(performedOn: string, year?: number, month?: number, quarter?: number): boolean {
  if (year === undefined) return true
  if (!performedOn.startsWith(`${year}-`)) return false
  const m = Number(performedOn.slice(5, 7))
  if (month !== undefined) return m === month
  if (quarter !== undefined) return Math.ceil(m / 3) === quarter
  return true
}

const songKey = (songId: string, title: string, artist: string) =>
  songId && !songId.startsWith('missing:') ? `id:${songId}` : `t:${title.trim().toLowerCase()}|${artist.trim().toLowerCase()}`

const byCountThenTitle = (a: SongReportRow, b: SongReportRow) => b.count - a.count || a.title.localeCompare(b.title) || a.key.localeCompare(b.key)

function tally(records: PerformanceRecord[]): { rows: SongReportRow[]; songsPerformed: number } {
  const rows = new Map<string, SongReportRow>()
  let songsPerformed = 0
  for (const record of records) for (const entry of record.entries) {
    if (entry.status !== 'played') continue
    songsPerformed++
    const key = songKey(entry.songId, entry.title, entry.artist)
    const row = rows.get(key)
    if (!row) rows.set(key, { key, title: entry.title, artist: entry.artist, count: 1, lastPerformedOn: record.performedOn })
    else {
      row.count++
      if (record.performedOn >= row.lastPerformedOn) { row.lastPerformedOn = record.performedOn; row.title = entry.title; row.artist = entry.artist }
    }
  }
  return { rows: [...rows.values()].sort(byCountThenTitle), songsPerformed }
}

/**
 * Performed songs only: songs that were never marked as performed do not appear. Voided records and skipped songs never count.
 * Choose a year, and optionally a month (1 to 12), or neither for all time.
 */
export function buildSongReport(records: PerformanceRecord[], year?: number, month?: number, quarter?: number): SongReport {
  const active = activePerformances(records)
  const years = [...new Set(active.map(r => Number(r.performedOn.slice(0, 4))))].sort((a, b) => b - a)
  const inPeriod = active.filter(r => dateInPeriod(r.performedOn, year, month, quarter))
  const { rows, songsPerformed } = tally(inPeriod)

  const months: MonthSummary[] = []
  if (year !== undefined && month === undefined) {
    for (let m = quarter === undefined ? 1 : quarter * 3 - 2; m <= (quarter === undefined ? 12 : quarter * 3); m++) {
      const monthRecords = inPeriod.filter(r => Number(r.performedOn.slice(5, 7)) === m)
      if (!monthRecords.length) continue
      const monthTally = tally(monthRecords)
      months.push({ month: m, sessions: monthRecords.length, songsPerformed: monthTally.songsPerformed, songs: monthTally.rows })
    }
  }

  const keyCounts = new Map<string, number>()
  for (const record of inPeriod) for (const entry of record.entries) {
    if (entry.status === 'played' && entry.performanceKey) keyCounts.set(entry.performanceKey, (keyCounts.get(entry.performanceKey) ?? 0) + 1)
  }
  const favoriteKey = [...keyCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null

  const mostActive = [...months].sort((a, b) => b.songsPerformed - a.songsPerformed || a.month - b.month)[0]

  // New songs: first-ever performance (all active history) falls inside this period.
  const firstSeen = new Map<string, string>()
  for (const record of [...active].sort((a, b) => a.performedOn.localeCompare(b.performedOn))) for (const entry of record.entries) {
    if (entry.status !== 'played') continue
    const key = songKey(entry.songId, entry.title, entry.artist)
    if (!firstSeen.has(key)) firstSeen.set(key, record.performedOn)
  }
  const newSongs = year === undefined ? [] : rows.filter(r => dateInPeriod(firstSeen.get(r.key)!, year, month, quarter))

  const top = rows.length ? rows.filter(r => r.count === rows[0].count) : []
  return {
    rows, years, sessions: inPeriod.length, songsPerformed, months,
    highlights: { topSongs: top, favoriteKey, mostActiveMonth: mostActive?.month ?? null, newSongs },
  }
}
