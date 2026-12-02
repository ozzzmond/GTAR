import type { SongLine } from '../types/gtar'
import { lyricTokens } from './liveLyrics'

// Read-only, memory-only structure of the active presentation: one entry per arrangement group, in order.
export interface PresentationStructure {
  readonly presentationUuid: string
  readonly groups: readonly Readonly<{ name: string; slides: readonly string[] }>[]
}
// repeatOfLineId: header of the nearest earlier full section a "back to X" step refers to.
export interface ChartSectionStep { readonly name: string; readonly headerLineId: number; readonly repeatOfLineId?: number }
// occurrence: rank of the live slide among slides of its group with identical lyric text, and how many there are.
export interface PositionMatch { readonly sectionLineId: number; readonly groupIndex: number; readonly occurrence: Readonly<{ rank: number; total: number }>; readonly repeatOfLineId?: number }

const normalizeName = (name: string) => name.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
const repeatMarker = /^back to\s+(.+)$/i

// Chart sections in playing order. A "back to X" header is its own step named X, so a
// repeated section keeps its own position in the chart.
export function chartSectionSteps(lines: readonly SongLine[]): ChartSectionStep[] {
  const steps: ChartSectionStep[] = []
  lines.forEach((line, headerLineId) => {
    if (line.type !== 'SECTION_HEADER') return
    const title = line.title.trim()
    const target = repeatMarker.exec(title)?.[1]
    const name = normalizeName(target ?? title)
    const repeatOf = target === undefined ? undefined : steps.findLast(step => step.repeatOfLineId === undefined && step.name === name)?.headerLineId
    steps.push({ name, headerLineId, ...(repeatOf === undefined ? {} : { repeatOfLineId: repeatOf }) })
  })
  return steps
}

// Maps the live slide index to a chart section only when ProPresenter's group order provably matches
// the chart (same count and names) and the slide at that index carries the live text. Otherwise null (neutral).
export function resolvePositionSection(
  structure: PresentationStructure | undefined, presentationUuid: string | undefined,
  slideIndex: number | null | undefined, liveText: string, steps: readonly ChartSectionStep[],
): PositionMatch | null {
  if (!structure || !presentationUuid || structure.presentationUuid.toLowerCase() !== presentationUuid.toLowerCase()) return null
  if (slideIndex === null || slideIndex === undefined || !Number.isSafeInteger(slideIndex) || slideIndex < 0) return null
  if (!steps.length || structure.groups.length !== steps.length) return null
  if (!structure.groups.every((group, index) => normalizeName(group.name) === steps[index].name)) return null
  let offset = 0
  for (let groupIndex = 0; groupIndex < structure.groups.length; groupIndex++) {
    const { slides } = structure.groups[groupIndex]
    if (slideIndex < offset + slides.length) {
      const wanted = lyricTokens(liveText).join(' ')
      if (lyricTokens(slides[slideIndex - offset]).join(' ') !== wanted) return null
      const same = slides.map((text, at) => lyricTokens(text).join(' ') === wanted ? at : -1).filter(at => at >= 0)
      return { sectionLineId: steps[groupIndex].headerLineId, groupIndex, occurrence: { rank: same.indexOf(slideIndex - offset), total: same.length }, ...(steps[groupIndex].repeatOfLineId === undefined ? {} : { repeatOfLineId: steps[groupIndex].repeatOfLineId }) }
    }
    offset += slides.length
  }
  return null
}

// Chord lines of one section, for lyric-free slides where there is no lyric line to highlight.
export function sectionChordLineIds(lines: readonly SongLine[], headerLineId: number): Set<number> {
  const ids = new Set<number>()
  for (let id = headerLineId + 1; id < lines.length && lines[id].type !== 'SECTION_HEADER'; id++) {
    if (lines[id].type === 'CHORD_ROW' || lines[id].type === 'CHORD_PRO') ids.add(id)
  }
  return ids
}
