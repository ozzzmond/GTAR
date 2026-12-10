/** #738 Draws recap slides on a canvas inside the device and returns PNG data. No network code. */
import { RECAP_HEIGHT, RECAP_WIDTH, type RecapSlide, type RecapText } from './performanceRecap'

/** The few canvas calls the recap needs; a real CanvasRenderingContext2D satisfies this. */
export interface RecapContext {
  fillStyle: string | CanvasGradient | CanvasPattern
  font: string
  textAlign: CanvasTextAlign
  textBaseline: CanvasTextBaseline
  fillRect(x: number, y: number, w: number, h: number): void
  fillText(text: string, x: number, y: number): void
  measureText(text: string): { width: number }
  beginPath(): void
  moveTo(x: number, y: number): void
  arcTo(x1: number, y1: number, x2: number, y2: number, r: number): void
  closePath(): void
  fill(): void
}

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'
const MIN_SCALE = 0.6

/** Largest size (down to 60%) at which the text fits maxWidth; when it still does not fit, the text is cut with an ellipsis. */
export function fitText(ctx: RecapContext, el: RecapText): { size: number; text: string } {
  const setFont = (size: number) => { ctx.font = `${el.weight} ${size}px ${FONT}` }
  let size = el.size
  const minSize = Math.floor(el.size * MIN_SCALE)
  setFont(size)
  while (ctx.measureText(el.text).width > el.maxWidth && size > minSize) { size -= 2; setFont(size) }
  if (ctx.measureText(el.text).width <= el.maxWidth) return { size, text: el.text }
  let cut = el.text
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > el.maxWidth) cut = cut.slice(0, -1)
  return { size, text: `${cut.trimEnd()}…` }
}

export function drawRecapSlide(ctx: RecapContext, slide: RecapSlide): void {
  for (const el of slide.elements) {
    if (el.type === 'rect') {
      ctx.fillStyle = el.fill
      if (!el.radius) { ctx.fillRect(el.x, el.y, el.w, el.h); continue }
      const r = Math.min(el.radius, el.w / 2, el.h / 2)
      ctx.beginPath()
      ctx.moveTo(el.x + r, el.y)
      ctx.arcTo(el.x + el.w, el.y, el.x + el.w, el.y + el.h, r)
      ctx.arcTo(el.x + el.w, el.y + el.h, el.x, el.y + el.h, r)
      ctx.arcTo(el.x, el.y + el.h, el.x, el.y, r)
      ctx.arcTo(el.x, el.y, el.x + el.w, el.y, r)
      ctx.closePath()
      ctx.fill()
      continue
    }
    const fitted = fitText(ctx, el)
    ctx.fillStyle = el.color
    ctx.font = `${el.weight} ${fitted.size}px ${FONT}`
    ctx.textAlign = el.align
    ctx.textBaseline = 'alphabetic'
    ctx.fillText(fitted.text, el.x, el.y)
  }
}

/** One PNG per slide. Browser only. */
export function renderRecapPng(slide: RecapSlide): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = RECAP_WIDTH
  canvas.height = RECAP_HEIGHT
  const ctx = canvas.getContext('2d')
  if (!ctx) return Promise.reject(new Error('Canvas is not available on this device.'))
  drawRecapSlide(ctx, slide)
  return new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Could not create the picture.'))), 'image/png'))
}
