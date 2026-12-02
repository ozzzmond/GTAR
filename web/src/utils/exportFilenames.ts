/**
 * Shared universal export filename formatting and safe ZIP entry naming helpers.
 * All timestamps use device-local date and 24-hour time with zero-padding: MM-DD-YYYY-HHMM.
 */

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** Formats a Date in device-local time as MM-DD-YYYY-HHMM (24-hour, zero-padded). */
export function formatExportTimestamp(date = new Date()): string {
  const mm = pad2(date.getMonth() + 1)
  const dd = pad2(date.getDate())
  const yyyy = String(date.getFullYear()).padStart(4, '0')
  const hh = pad2(date.getHours())
  const min = pad2(date.getMinutes())
  return `${mm}-${dd}-${yyyy}-${hh}${min}`
}

export const backupExportFileName = (date = new Date()): string =>
  `${formatExportTimestamp(date)}-backup.json`

export const setlistExportFileName = (setlistName: string): string =>
  `${sanitizeExportBaseName(setlistName, 'export')}-setlist.json`

export const songsZipExportFileName = (date = new Date()): string =>
  `${formatExportTimestamp(date)}-songs.zip`

/**
 * Sanitizes a user-facing name into a safe single-segment base filename (without extension).
 * Prevents directory traversal, path separators, control characters, and reserved characters
 * while preserving readable spaces, hyphens, and Unicode characters.
 */
export function sanitizeExportBaseName(name: string, fallback = 'export'): string {
  // Strip path separators, reserved filename characters, and ASCII control chars.
  // eslint-disable-next-line no-control-regex -- control characters are invalid in file names
  let cleaned = String(name ?? '').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, ' ')
  // Collapse whitespace and trim leading/trailing dots and spaces to block '.' / '..' / hidden dot names.
  cleaned = cleaned.replace(/\s+/g, ' ').replace(/^[.\s]+|[.\s]+$/g, '')
  if (cleaned.length > 80) {
    cleaned = cleaned.slice(0, 80).replace(/^[.\s]+|[.\s]+$/g, '')
  }
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return fallback
  }
  return cleaned
}

export function sanitizeSongEntryBaseName(title: string, fallback = 'song'): string {
  return sanitizeExportBaseName(title, fallback)
}

/**
 * Produces unique, case-insensitive collision-free `.txt` entry names for a list of song titles.
 * Duplicate or case-colliding titles receive deterministic ` (2)`, ` (3)`, ... suffixes.
 */
export function buildUniqueSongZipEntryNames(titles: string[], fallback = 'song'): string[] {
  const usedLower = new Set<string>()
  return titles.map((title) => {
    const base = sanitizeSongEntryBaseName(title, fallback)
    let candidate = `${base}.txt`
    let suffix = 2
    while (usedLower.has(candidate.toLowerCase())) {
      candidate = `${base} (${suffix}).txt`
      suffix += 1
    }
    usedLower.add(candidate.toLowerCase())
    return candidate
  })
}
