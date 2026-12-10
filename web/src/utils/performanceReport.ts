/** #734 Song report: how often each song was performed, from confirmed performance records. Pure and deterministic. */
import type { ActiveSongState, WebSetlist } from '../types/gtar'
import { resolveSetlistSong } from './setlistSongs'
import { activePerformances, type PerformanceRecord } from './performanceHistory'

export interface SongReportRow {
  /** Song id when known, otherwise lower-cased title and artist. */
  key: string
  title: string
  artist: string
  /** Times performed in the chosen year (all time when no year). */
  count: number
  /** Latest performance date in the chosen period; empty when never performed. */
  lastPerformedOn: string
  /** Names of the active setlists that currently hold this song. */
  setlists: string[]
}

export interface SongReport {
  rows: SongReportRow[]
  years: number[]
  sessions: number
  songsPerformed: number
}

const identity = (id: string | number | undefined, title: string, artist: string) =>
  id !== undefined && String(id) !== '' ? `id:${String(id)}` : `t:${title.trim().toLowerCase()}|${artist.trim().toLowerCase()}`

/**
 * Songs that were performed (with counts) plus songs currently in a setlist that were never performed in the period (count 0).
 * Voided records and skipped songs never count. Order: count high to low, then title.
 */
export function buildSongReport(records: PerformanceRecord[], setlists: WebSetlist[], songs: ActiveSongState[], year?: number): SongReport {
  const active = activePerformances(records)
  const years = [...new Set(active.map(r => Number(r.performedOn.slice(0, 4))))].sort((a, b) => b - a)
  const inPeriod = active.filter(r => year === undefined || r.performedOn.startsWith(`${year}-`))
  const rows = new Map<string, SongReportRow>()
  let songsPerformed = 0

  for (const record of inPeriod) for (const entry of record.entries) {
    if (entry.status !== 'played') continue
    songsPerformed++
    const key = identity(entry.songId, entry.title, entry.artist)
    const row = rows.get(key)
    if (!row) rows.set(key, { key, title: entry.title, artist: entry.artist, count: 1, lastPerformedOn: record.performedOn, setlists: [] })
    else {
      row.count++
      if (record.performedOn >= row.lastPerformedOn) { row.lastPerformedOn = record.performedOn; row.title = entry.title; row.artist = entry.artist }
    }
  }

  for (const setlist of setlists) {
    if (setlist.isDeleted) continue
    for (const ref of setlist.songs) {
      const song = resolveSetlistSong(ref, songs)
      if (song?.isDeleted) continue
      const id = song?.id ?? ref.id
      const key = identity(typeof id === 'string' && id.startsWith('missing:') ? undefined : id, song?.title ?? ref.title, song?.artist ?? ref.artist ?? '')
      let row = rows.get(key)
      if (!row) {
        row = { key, title: song?.title ?? ref.title, artist: song?.artist ?? ref.artist ?? '', count: 0, lastPerformedOn: '', setlists: [] }
        rows.set(key, row)
      }
      if (!row.setlists.includes(setlist.name)) row.setlists.push(setlist.name)
    }
  }

  const sorted = [...rows.values()].map(r => ({ ...r, setlists: [...r.setlists].sort((a, b) => a.localeCompare(b)) }))
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title) || a.key.localeCompare(b.key))
  return { rows: sorted, years, sessions: inPeriod.length, songsPerformed }
}
