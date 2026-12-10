/** #740: viewport position of the caret inside a textarea, measured with a hidden mirror element. */
const MIRRORED = [
  'boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth',
  'borderBottomWidth', 'borderLeftWidth', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight',
  'textTransform', 'tabSize', 'whiteSpace', 'wordBreak', 'overflowWrap',
] as const

export interface CaretPoint { left: number; top: number; bottom: number }

export function getCaretPoint(textarea: HTMLTextAreaElement, index: number): CaretPoint {
  const rect = textarea.getBoundingClientRect()
  const style = window.getComputedStyle(textarea)
  const mirror = document.createElement('div')
  for (const prop of MIRRORED) mirror.style[prop] = style[prop]
  mirror.style.position = 'absolute'
  mirror.style.visibility = 'hidden'
  mirror.style.top = '0'
  mirror.style.left = '-9999px'
  mirror.style.whiteSpace = 'pre-wrap'
  mirror.style.overflowWrap = 'break-word'
  mirror.textContent = textarea.value.slice(0, index)
  const marker = document.createElement('span')
  marker.textContent = '​'
  mirror.appendChild(marker)
  document.body.appendChild(mirror)
  const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.4 || 18
  const left = marker.offsetLeft
  const top = marker.offsetTop
  document.body.removeChild(mirror)
  const x = rect.left + left - textarea.scrollLeft
  const y = rect.top + top - textarea.scrollTop
  return { left: x, top: y, bottom: y + lineHeight }
}
