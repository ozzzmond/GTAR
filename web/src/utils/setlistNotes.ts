/** #735 Setlist description and per-entry notes. Notes belong to a setlist entry and never touch song content. */
import type { WebSetlist } from '../types/gtar'

export const MAX_SETLIST_DESCRIPTION = 500
export const MAX_SETLIST_NOTE = 300

/** Trims and caps the text; an empty result means "no note" and the field is omitted. */
export function cleanSetlistText(text: string, max: number): string {
  return text.trim().slice(0, max)
}

export function setSetlistDescription(setlist: WebSetlist, text: string): WebSetlist {
  const description = cleanSetlistText(text, MAX_SETLIST_DESCRIPTION)
  const { description: _previous, ...rest } = setlist
  void _previous
  return description ? { ...rest, description } : rest
}

/** Sets the note of one entry, found by its entryId (the same song twice would stay independent). */
export function setSetlistEntryNote(setlist: WebSetlist, entryId: string, text: string): WebSetlist {
  const note = cleanSetlistText(text, MAX_SETLIST_NOTE)
  let changed = false
  const songs = setlist.songs.map(ref => {
    if (ref.entryId !== entryId) return ref
    changed = true
    const { note: _previous, ...rest } = ref
    void _previous
    return note ? { ...rest, note } : rest
  })
  return changed ? { ...setlist, songs } : setlist
}
