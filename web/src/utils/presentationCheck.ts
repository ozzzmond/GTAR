import { parseGtarSong } from './songParser'
import { lyricTokens, projectLyrics } from './liveLyrics'
import { chartSectionSteps } from './presentationPosition'
import { normalizePresentationTitle } from './setlistAutoFollow'
import type { PresentationCheckData } from '../extensions/host/ExtensionHost'

// Setup check: does a chart mirror the presentation open in ProPresenter? Pure and read-only; the slide text
// stays in memory and is only compared, never stored or logged.
export type CheckData = PresentationCheckData

export type CheckLyrics = 'ok' | 'blank' | 'diff' | 'no-target'
export interface CheckRow {
  readonly position: number
  readonly chartTitle: string
  readonly groupName: string | null
  readonly startIndex: number | null
  readonly nameOk: boolean
  readonly lyrics: CheckLyrics | null
  readonly diff?: Readonly<{ word: number; chart: string; slide: string; chartWords: number; slideWords: number }>
  readonly repeatHasOwnLyrics: boolean
}
export type CheckProblem =
  | { readonly kind: 'count'; readonly chart: number; readonly slides: number }
  | { readonly kind: 'name'; readonly position: number; readonly chart: string; readonly group: string }
  | { readonly kind: 'disabled' }
export interface CheckResult {
  readonly rows: readonly CheckRow[]
  readonly problems: readonly CheckProblem[]
  readonly willApply: boolean
  readonly titleMismatch: boolean
}

const normalizeName = (name: string) => name.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()

export function comparePresentation(chart: string, data: CheckData, songTitle: string): CheckResult {
  const lines = parseGtarSong(chart, 0).lines
  const steps = chartSectionSteps(lines)
  const lyricsBySection = new Map<number, string[]>()
  for (const line of projectLyrics(lines)) lyricsBySection.set(line.sectionId, [...(lyricsBySection.get(line.sectionId) ?? []), ...line.tokens])
  const problems: CheckProblem[] = []
  if (steps.length !== data.groups.length) problems.push({ kind: 'count', chart: steps.length, slides: data.groups.length })
  if (data.groups.some(group => group.slides.some(slide => !slide.enabled))) problems.push({ kind: 'disabled' })
  const rows: CheckRow[] = []
  let start = 0
  for (let position = 0; position < Math.max(steps.length, data.groups.length); position++) {
    const step = steps[position]
    const group = data.groups[position]
    const startIndex = group ? start : null
    if (group) start += group.slides.length
    const chartTitle = step ? String((lines[step.headerLineId] as { title: string }).title).trim() : ''
    const nameOk = !!step && !!group && step.name === normalizeName(group.name)
    if (step && group && !nameOk) problems.push({ kind: 'name', position: position + 1, chart: chartTitle, group: group.name })
    if (!step || !group) { rows.push({ position: position + 1, chartTitle, groupName: group?.name ?? null, startIndex, nameOk: false, lyrics: null, repeatHasOwnLyrics: false }); continue }
    const isRepeat = /^back to\s+/i.test(chartTitle)
    const got = group.slides.flatMap(slide => lyricTokens(slide.text))
    const repeatHasOwnLyrics = isRepeat && (lyricsBySection.get(step.headerLineId)?.length ?? 0) > 0
    if (isRepeat && step.repeatOfLineId === undefined) { rows.push({ position: position + 1, chartTitle, groupName: group.name, startIndex, nameOk, lyrics: 'no-target', repeatHasOwnLyrics }); continue }
    const wanted = lyricsBySection.get(step.repeatOfLineId ?? step.headerLineId)
    const expected = wanted ?? []
    if (got.length === expected.length && got.every((word, at) => word === expected[at])) {
      rows.push({ position: position + 1, chartTitle, groupName: group.name, startIndex, nameOk, lyrics: got.length ? 'ok' : 'blank', repeatHasOwnLyrics })
      continue
    }
    let word = 0
    while (word < got.length && word < expected.length && got[word] === expected[word]) word++
    rows.push({ position: position + 1, chartTitle, groupName: group.name, startIndex, nameOk, lyrics: 'diff', repeatHasOwnLyrics,
      diff: { word: word + 1, chart: expected[word] ?? '', slide: got[word] ?? '', chartWords: expected.length, slideWords: got.length } })
  }
  const titleMismatch = !!data.title && !!songTitle && normalizePresentationTitle(data.title) !== normalizePresentationTitle(songTitle)
  return { rows, problems, willApply: problems.length === 0 && steps.length > 0, titleMismatch }
}
