import type { SectionTagContext } from '../utils/sectionTagSuggest'

export interface SectionTagOpen { context: SectionTagContext; index: number; textarea: HTMLTextAreaElement }
type Open = SectionTagOpen

export function SectionTagSuggestList({ open, onPick }: { open: Open | null; onPick: (name: string) => void }) {
  if (!open) return null
  return (
    <div
      role="listbox"
      aria-label="Section tag suggestions"
      data-testid="section-tag-suggest"
      className="absolute left-3 bottom-3 z-20 max-h-48 min-w-40 overflow-y-auto rounded-lg border border-app-border bg-app-surface p-1 shadow-xl"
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
          [{name}]
        </div>
      ))}
    </div>
  )
}
