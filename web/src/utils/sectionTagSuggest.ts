/**
 * #740: suggestions for `[SECTION]` tags in the ChordPro editor.
 * Only a `[` that starts a line (leading spaces allowed) is a section-tag context. A `[` inside a lyric
 * line is a chord, so it never opens suggestions. Pure functions; the editors own the text and caret.
 */

export const SECTION_TAG_NAMES: readonly string[] = [
  'Intro', 'Verse', 'Verse 1', 'Verse 2', 'Verse 3', 'Verse 4', 'Pre-Chorus', 'Chorus', 'Post-Chorus',
  'Bridge', 'Interlude', 'Instrumental', 'Solo', 'Hook', 'Refrain', 'Breakdown', 'Tag', 'Tab', 'Ending', 'Coda', 'Outro',
]

export interface SectionTagContext {
  /** Index of the opening `[`. */
  start: number
  /** Index just after the text the suggestion replaces (caret, plus a `]` that already follows it). */
  end: number
  query: string
  matches: string[]
}

const normalize = (value: string) => value.toLowerCase().replace(/[-\s]+/g, '')

export function matchSectionTags(query: string): string[] {
  const q = normalize(query)
  return SECTION_TAG_NAMES.filter(name => normalize(name).startsWith(q))
}

/** Context at a collapsed caret, or null when no suggestion should show. */
export function getSectionTagContext(text: string, caret: number): SectionTagContext | null {
  if (caret < 1 || caret > text.length) return null
  const lineStart = text.lastIndexOf('\n', caret - 1) + 1
  const before = text.slice(lineStart, caret)
  const match = /^[ \t]*\[([A-Za-z0-9 -]*)$/.exec(before)
  if (!match) return null
  const query = match[1]
  const matches = matchSectionTags(query)
  // Nothing to offer, or the typed text is already exactly one suggestion.
  if (!matches.length || (matches.length === 1 && matches[0].toLowerCase() === query.toLowerCase() && text[caret] === ']')) return null
  return { start: caret - query.length - 1, end: text[caret] === ']' ? caret + 1 : caret, query, matches }
}

export function applySectionTag(text: string, context: SectionTagContext, name: string): { text: string; caret: number } {
  const tag = `[${name}]`
  return { text: text.slice(0, context.start) + tag + text.slice(context.end), caret: context.start + tag.length }
}
