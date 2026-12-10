import { useState } from 'react'
import { StickyNote } from 'lucide-react'

interface Props {
  /** Note for the current setlist entry. */
  note?: string
  /** Setlist description; shown with the first song only. */
  description?: string
  bottom: string
}

/** #735: one-line chip for the current song's setlist note. Tap to read all of it. Hidden when there is nothing to show. */
export function StageSetlistNote({ note, description, bottom }: Props) {
  const [expanded, setExpanded] = useState(false)
  if (!note && !description) return null
  const summary = note || description!
  return (
    <button
      type="button"
      data-testid="stage-setlist-note"
      aria-expanded={expanded}
      aria-label={expanded ? 'Hide setlist note' : 'Show setlist note'}
      onClick={(e) => { e.stopPropagation(); setExpanded(open => !open) }}
      className="fixed left-1/2 -translate-x-1/2 z-30 max-w-[min(92vw,34rem)] flex items-start gap-1.5 px-3 py-1.5 rounded-xl border bg-app-surface/95 backdrop-blur-md shadow-lg text-xs text-app-heading text-left cursor-pointer select-none"
      style={{ borderColor: 'var(--custom-dock-border)', bottom }}
    >
      <StickyNote className="w-3.5 h-3.5 shrink-0 mt-0.5 text-app-accent" aria-hidden="true" />
      {expanded ? (
        <span className="min-w-0 whitespace-pre-wrap break-words space-y-1">
          {description && <span data-testid="stage-setlist-description" className="block text-app-muted">{description}</span>}
          {note && <span data-testid="stage-setlist-note-text" className="block">{note}</span>}
        </span>
      ) : (
        <span data-testid="stage-setlist-note-text" className="min-w-0 truncate">{summary}</span>
      )}
    </button>
  )
}
