import type { SectionTagContext } from '../utils/sectionTagSuggest'
import type { CaretPoint } from '../utils/caretPosition'

export interface SectionTagOpen { context: SectionTagContext; point: CaretPoint; index: number; textarea: HTMLTextAreaElement }
type Open = SectionTagOpen

export function SectionTagSuggestList({ open, onPick }: { open: Open | null; onPick: (name: string) => void }) {
  if (!open) return null
  // Opens just below the typed "[", or above it when there is no room below.
  const height = Math.min(open.context.matches.length * 32 + 8, 192)
  const below = open.point.bottom + height + 8 <= window.innerHeight
  const left = Math.max(8, Math.min(open.point.left, window.innerWidth - 168))
  const top = below ? open.point.bottom + 4 : Math.max(8, open.point.top - height - 4)
  return (
    <div
      role="listbox"
      aria-label="Section tag suggestions"
      data-testid="section-tag-suggest"
      style={{ position: 'fixed', left, top }}
      className="z-50 max-h-48 min-w-40 overflow-y-auto rounded-lg border border-app-border bg-app-surface p-1 shadow-xl"
    >
      {open.context.matches.map((name, i) => (
        <div
          key={name}
          role="option"
          aria-selected={i === open.index}
          data-testid={`section-tag-option-${name}`}
          onMouseDown={(e) => { e.preventDefault(); onPick(name) }}
          className={`px-2.5 py-1.5 rounded font-mono text-xs cursor-pointer ${i === open.index ? 'bg-app-action/20 text-app-action font-bold' : 'text-app-text'}`}
        >
          {open.context.kind === 'arrangement' ? name : `[${name}]`}
        </div>
      ))}
    </div>
  )
}
