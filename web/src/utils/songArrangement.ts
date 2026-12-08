import type { SongLine } from '../types/gtar'

/**
 * Native song arrangement (#728). The playing order lives in the song text as one ChordPro meta
 * directive, so backup, sharing and sync carry it with rawContent and no schema changes:
 *
 *   {meta: arrangement Intro, Verse 1, Chorus, Verse 2, Chorus, Bridge, Chorus}
 *
 * Each comma-separated label names a section header in the chart. When two full headers share a
 * name, the label needs an ordinal ("Chorus#2"). A "Back to X" header is a repeat marker, not a
 * new section, so labels never resolve to it. Resolution is all or nothing: any unknown or
 * ambiguous label turns the arrangement off and Stage keeps its existing section navigation.
 * Nothing here rewrites song content.
 */

export interface ArrangementStep {
  readonly label: string
  readonly headerLineId: number
}

export type ArrangementResult =
  | { readonly status: 'none' }
  | { readonly status: 'invalid'; readonly reason: string }
  | { readonly status: 'ready'; readonly steps: readonly ArrangementStep[] }

export const MAX_ARRANGEMENT_STEPS = 200

const directivePattern = /^\s*\{\s*meta\s*:\s*arrangement\s+([^}]*)\}\s*$/i
const repeatMarker = /^back to\s+/i
const ordinalPattern = /^(.*?)\s*#\s*(\d+)$/

const normalizeName = (name: string) => name.normalize('NFKC').toLowerCase().replace(/[:\s]+$/, '').replace(/\s+/g, ' ').trim()

/** Labels from the first arrangement directive, or null when the song has none. */
export function parseArrangementDirective(rawContent: string): string[] | null {
  for (const line of rawContent.split(/\r?\n/)) {
    const match = directivePattern.exec(line)
    if (!match) continue
    return match[1].split(',').map(label => label.trim()).filter(Boolean)
  }
  return null
}

/** Maps arrangement labels to section header line ids of the parsed chart. */
export function resolveArrangement(rawContent: string, lines: readonly SongLine[]): ArrangementResult {
  const labels = parseArrangementDirective(rawContent)
  if (labels === null) return { status: 'none' }
  if (!labels.length) return { status: 'invalid', reason: 'Arrangement is empty' }
  if (labels.length > MAX_ARRANGEMENT_STEPS) return { status: 'invalid', reason: `Arrangement has more than ${MAX_ARRANGEMENT_STEPS} steps` }

  const headersByName = new Map<string, number[]>()
  lines.forEach((line, lineId) => {
    if (line.type !== 'SECTION_HEADER') return
    const title = line.title.trim()
    if (!title || repeatMarker.test(title)) return
    const name = normalizeName(title)
    const list = headersByName.get(name)
    if (list) list.push(lineId)
    else headersByName.set(name, [lineId])
  })

  const steps: ArrangementStep[] = []
  for (const label of labels) {
    const ordinal = ordinalPattern.exec(label)
    const name = normalizeName(ordinal ? ordinal[1] : label)
    const matches = headersByName.get(name)
    if (!matches) return { status: 'invalid', reason: `No section named "${label}"` }
    if (ordinal) {
      const index = Number(ordinal[2]) - 1
      if (index < 0 || index >= matches.length) return { status: 'invalid', reason: `No section "${label}"` }
      steps.push({ label, headerLineId: matches[index] })
    } else {
      if (matches.length > 1) return { status: 'invalid', reason: `"${label}" matches ${matches.length} sections; use ${label}#1 to ${label}#${matches.length}` }
      steps.push({ label, headerLineId: matches[0] })
    }
  }
  return { status: 'ready', steps }
}

/**
 * Cursor when a song opens: 0 when the first step is the chart's first section (already on
 * screen at the top), otherwise -1 so the first Page Down goes to step one.
 */
export function initialArrangementCursor(steps: readonly ArrangementStep[], lines: readonly SongLine[]): number {
  if (!steps.length) return -1
  const firstHeader = lines.findIndex(line => line.type === 'SECTION_HEADER')
  return steps[0].headerLineId === firstHeader ? 0 : -1
}

/** Next cursor for one Page Up/Down press. Clamped: never leaves the arrangement or the song. */
export function stepArrangementCursor(cursor: number, direction: 1 | -1, length: number): number {
  if (length <= 0) return -1
  if (direction === 1) return Math.min(length - 1, cursor + 1)
  return cursor < 0 ? -1 : Math.max(0, cursor - 1)
}

/** "07/13" style position for the progress chip, or null before the first step. */
export function arrangementPositionLabel(cursor: number, length: number): string | null {
  if (cursor < 0 || cursor >= length) return null
  const width = Math.max(2, String(length).length)
  return `${String(cursor + 1).padStart(width, '0')}/${String(length).padStart(width, '0')}`
}
