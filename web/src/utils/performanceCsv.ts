/** #734 CSV export of performance history: one row per song entry, ready for Excel or Google Sheets. Pure. */
import { activePerformances, type PerformanceRecord } from './performanceHistory'

const UTF8_BOM = String.fromCharCode(0xFEFF)

export const PERFORMANCE_CSV_HEADER = ['date', 'setlist', 'position', 'song', 'artist', 'key', 'status', 'record_id'] as const

/** RFC 4180 quoting. Cells that a spreadsheet could read as a formula get a leading apostrophe. */
export function csvCell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/**
 * Active (not voided) records in the period, oldest first. Skipped songs are included with status "skipped".
 * Starts with a UTF-8 byte order mark so Excel reads accents and Filipino text correctly.
 */
export function performancesToCsv(records: PerformanceRecord[], year?: number, month?: number): string {
  const prefix = year === undefined ? '' : month === undefined ? `${year}-` : `${year}-${String(month).padStart(2, '0')}-`
  const rows = activePerformances(records)
    .filter(r => r.performedOn.startsWith(prefix))
    .sort((a, b) => a.performedOn.localeCompare(b.performedOn) || a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id))
    .flatMap(record => [...record.entries].sort((a, b) => a.position - b.position).map(entry =>
      [record.performedOn, record.setlistName, entry.position + 1, entry.title, entry.artist, entry.performanceKey ?? '', entry.status, record.id].map(csvCell).join(',')))
  return UTF8_BOM + [PERFORMANCE_CSV_HEADER.join(','), ...rows].join('\r\n') + '\r\n'
}

export function performanceCsvFileName(year?: number, month?: number): string {
  const period = year === undefined ? 'all-time' : month === undefined ? String(year) : `${year}-${String(month).padStart(2, '0')}`
  return `gtar-performances-${period}.csv`
}
