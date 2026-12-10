import { useCallback, useEffect, useRef, useState } from 'react'
import type React from 'react'
import { applySectionTag, getSectionTagContext } from '../utils/sectionTagSuggest'
import { getCaretPoint } from '../utils/caretPosition'
import type { SectionTagOpen as Open } from './SectionTagSuggest'

/**
 * #740: suggestion state for a textarea. `apply` must write the new text through the editor's own change handler and
 * place the caret, so history, key checks and sync behave as for any other edit.
 */
export function useSectionTagSuggest(apply: (textarea: HTMLTextAreaElement, text: string, caret: number) => void, getDocument?: () => string) {
  const [open, setOpen] = useState<Open | null>(null)
  const openRef = useRef<Open | null>(null)
  const set = useCallback((next: Open | null) => { openRef.current = next; setOpen(next) }, [])

  const refresh = useCallback((textarea: HTMLTextAreaElement) => {
    if (textarea.selectionStart !== textarea.selectionEnd) return set(null)
    const context = getSectionTagContext(textarea.value, textarea.selectionStart, getDocument?.())
    if (!context) return set(null)
    const prev = openRef.current
    set({ context, point: getCaretPoint(textarea, context.start), index: prev && prev.textarea === textarea && prev.context.query === context.query ? prev.index : 0, textarea })
  }, [set, getDocument])

  // The list is anchored to the caret; scrolling or resizing would leave it behind, so close it.
  const isOpen = open !== null
  useEffect(() => {
    if (!isOpen) return
    const close = () => set(null)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close) }
  }, [isOpen, set])

  const accept = useCallback((name: string) => {
    const current = openRef.current
    if (!current) return
    const result = applySectionTag(current.textarea.value, current.context, name)
    set(null)
    apply(current.textarea, result.text, result.caret)
  }, [apply, set])

  /** Returns true when the key was used by the suggestion list. */
  const handleKeyDown = useCallback((event: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    const current = openRef.current
    if (!current || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return false
    const count = current.context.matches.length
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      set({ ...current, index: (current.index + (event.key === 'ArrowDown' ? 1 : -1) + count) % count })
      return true
    }
    if (event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey)) {
      event.preventDefault()
      accept(current.context.matches[current.index])
      return true
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      set(null)
      return true
    }
    return false
  }, [accept, set])

  return { open, refresh, handleKeyDown, accept, dismiss: () => set(null) }
}
