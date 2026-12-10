/**
 * #740: suggestions for `[SECTION]` tags in the ChordPro editor.
 * Only a `[` that starts a line (leading spaces allowed) is a section-tag context. A `[` inside a lyric
 * line is a chord, so it never opens suggestions. Pure functions; the editors own the text and caret.
 */

export const SECTION_TAG_NAMES: readonly string[] = [
  'Intro', 'Verse 1', 'Verse 2', 'Verse 3', 'Pre-Chorus', 'Chorus', 'Post-Chorus',
  'Bridge', 'Interlude', 'Instrumental', 'Solo', 'Hook', 'Refrain', 'Breakdown', 'Tag', 'Tab', 'Ending', 'Coda', 'Outro',
]

export interface SectionTagContext {
  /** 'tag' completes a `[Name]` header; 'arrangement' completes one label inside a `{meta: arrangement ...}` line. */
  kind: 'tag' | 'arrangement'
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

const ARRANGEMENT_LINE = /^\s*\{\s*meta\s*:\s*arrang\w*\s+([^}]*)$/i
const HEADER_LINE = /^\s*\[([^\]]+)\]\s*$/

/** Section labels found in the song, numbered ("Chorus#2") when a name repeats, as the arrangement directive expects. */
function documentLabels(documentText: string): string[] {
  const titles = documentText.split(/\r?\n/).map(line => HEADER_LINE.exec(line)?.[1].trim() ?? '')
    .filter(title => title && !/^back to\s/i.test(title))
  const key = (title: string) => normalize(title)
  const totals = new Map<string, number>()
  for (const title of titles) totals.set(key(title), (totals.get(key(title)) ?? 0) + 1)
  const seen = new Map<string, number>()
  return titles.map(title => {
    const n = (seen.get(key(title)) ?? 0) + 1
    seen.set(key(title), n)
    return (totals.get(key(title)) ?? 0) > 1 ? `${title}#${n}` : title
  })
}

/** Inside a `{meta: arrangement ...}` line: suggest the song's own sections for the label being typed. */
function getArrangementContext(text: string, caret: number, documentText: string): SectionTagContext | null {
  const lineStart = text.lastIndexOf('\n', caret - 1) + 1
  const before = text.slice(lineStart, caret)
  const line = ARRANGEMENT_LINE.exec(before)
  if (!line) return null
  const token = /(?:^|,)(\s*\[?)([^,[\]]*)$/.exec(line[1])
  if (!token) return null
  const query = token[2]
  const labels = documentLabels(documentText)
  const pool = labels.length ? labels : [...SECTION_TAG_NAMES]
  const q = normalize(query)
  const matches = pool.filter((label, i) => pool.indexOf(label) === i && normalize(label).startsWith(q))
  if (!matches.length || (matches.length === 1 && matches[0] === query)) return null
  return { kind: 'arrangement', start: caret - query.length - token[1].replace(/^\s*/, '').length, end: caret, query, matches }
}

/** Context at a collapsed caret, or null when no suggestion should show. */
export function getSectionTagContext(text: string, caret: number, documentText: string = text): SectionTagContext | null {
  if (caret < 1 || caret > text.length) return null
  const arrangement = getArrangementContext(text, caret, documentText)
  if (arrangement) return arrangement
  const lineStart = text.lastIndexOf('\n', caret - 1) + 1
  const before = text.slice(lineStart, caret)
  const match = /^[ \t]*\[([A-Za-z0-9 -]*)$/.exec(before)
  if (!match) return null
  const query = match[1]
  const matches = matchSectionTags(query)
  // Nothing to offer, or the typed text is already exactly one suggestion.
  if (!matches.length || (matches.length === 1 && matches[0].toLowerCase() === query.toLowerCase() && text[caret] === ']')) return null
  return { kind: 'tag', start: caret - query.length - 1, end: text[caret] === ']' ? caret + 1 : caret, query, matches }
}

export function applySectionTag(text: string, context: SectionTagContext, name: string): { text: string; caret: number } {
  const tag = context.kind === 'arrangement' ? name : `[${name}]`
  return { text: text.slice(0, context.start) + tag + text.slice(context.end), caret: context.start + tag.length }
}
