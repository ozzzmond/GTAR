/**
 * #738 GTAR Recap: shareable picture slides for a month, quarter or year, built from the Song Report.
 * This file only describes the slides (text and rectangles with positions). It is pure and deterministic;
 * recapRender.ts draws them on a canvas inside the device. Nothing is sent anywhere.
 */
import type { SongReport, SongReportRow } from './performanceReport'

export const RECAP_WIDTH = 1080
export const RECAP_HEIGHT = 1350

export const RECAP_COLORS = {
  background: '#1a1408',
  panel: '#2b2110',
  accent: '#f59e0b',
  text: '#fff7e6',
  muted: '#c2b08a',
} as const

export interface RecapRect { type: 'rect'; x: number; y: number; w: number; h: number; fill: string; radius?: number }
export interface RecapText {
  type: 'text'
  x: number
  y: number
  text: string
  /** Largest font size in px. The renderer shrinks the text to fit maxWidth (down to 60%), then cuts it with an ellipsis. */
  size: number
  weight: 'normal' | 'bold'
  color: string
  align: 'left' | 'center' | 'right'
  maxWidth: number
}
export type RecapElement = RecapRect | RecapText

export interface RecapSlide { id: 'cover' | 'song' | 'top' | 'keys' | 'new'; elements: RecapElement[] }

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export interface RecapPeriod { year: number; month?: number; quarter?: number }

export function recapPeriodLabel(period: RecapPeriod): string {
  if (period.month !== undefined) return `${MONTH_NAMES[period.month - 1]} ${period.year}`
  if (period.quarter !== undefined) return `Q${period.quarter} ${period.year}`
  return String(period.year)
}

export function recapFileBase(period: RecapPeriod): string {
  if (period.month !== undefined) return `gtar-recap-${period.year}-${String(period.month).padStart(2, '0')}`
  if (period.quarter !== undefined) return `gtar-recap-${period.year}-Q${period.quarter}`
  return `gtar-recap-${period.year}`
}

const W = RECAP_WIDTH
const H = RECAP_HEIGHT
const PAD = 90
const INNER = W - PAD * 2
const C = RECAP_COLORS

const text = (x: number, y: number, value: string, size: number, color: string, opts: Partial<Pick<RecapText, 'weight' | 'align' | 'maxWidth'>> = {}): RecapText => ({
  type: 'text', x, y, text: value, size, color, weight: opts.weight ?? 'normal', align: opts.align ?? 'left', maxWidth: opts.maxWidth ?? INNER,
})
const rect = (x: number, y: number, w: number, h: number, fill: string, radius = 0): RecapRect => ({ type: 'rect', x, y, w, h, fill, radius })

const shorten = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value)

/** Breaks a title into at most two lines on word boundaries; the second line is shortened if still too long. */
export function wrapTitle(title: string, maxChars: number): string[] {
  if (title.length <= maxChars) return [title]
  const words = title.split(/\s+/)
  let first = ''
  let i = 0
  while (i < words.length && (first ? `${first} ${words[i]}` : words[i]).length <= maxChars) { first = first ? `${first} ${words[i]}` : words[i]; i++ }
  if (!first) return [shorten(title, maxChars)]
  return [first, shorten(words.slice(i).join(' '), maxChars)]
}

const frame = (label: string, heading: string): RecapElement[] => [
  rect(0, 0, W, H, C.background),
  rect(0, 0, W, 14, C.accent),
  text(PAD, 120, 'GTAR RECAP', 34, C.accent, { weight: 'bold' }),
  text(W - PAD, 120, label, 34, C.muted, { align: 'right', maxWidth: 500 }),
  text(PAD, 215, heading, 56, C.text, { weight: 'bold' }),
]

const footer = (line: string): RecapElement[] => [text(W / 2, H - 70, line, 30, C.muted, { align: 'center' })]

const songLine = (row: SongReportRow) => row.artist ? `${row.title} · ${row.artist}` : row.title

/** Slides for the chosen period. Slides with nothing to show are left out; no performed songs gives no slides. */
export function buildRecapSlides(report: SongReport, period: RecapPeriod): RecapSlide[] {
  if (report.rows.length === 0) return []
  const label = recapPeriodLabel(period)
  const { highlights } = report
  const closing = period.month === undefined && period.quarter === undefined ? `See you in ${period.year + 1}!` : 'See you next time!'
  const slides: RecapSlide[] = []

  const stat = (y: number, value: string, caption: string): RecapElement[] => [
    rect(PAD, y, INNER, 200, C.panel, 28),
    text(PAD + 50, y + 125, value, 100, C.accent, { weight: 'bold', maxWidth: 360 }),
    text(PAD + 440, y + 118, caption, 44, C.text, { maxWidth: INNER - 490 }),
  ]
  slides.push({ id: 'cover', elements: [
    rect(0, 0, W, H, C.background), rect(0, 0, W, 14, C.accent),
    text(W / 2, 330, 'GTAR RECAP', 44, C.accent, { weight: 'bold', align: 'center' }),
    text(W / 2, 520, label, 150, C.text, { weight: 'bold', align: 'center' }),
    ...stat(640, String(report.sessions), report.sessions === 1 ? 'worship service' : 'worship services'),
    ...stat(880, String(report.songsPerformed), report.songsPerformed === 1 ? 'song performed' : 'songs performed'),
    ...stat(1120, String(report.rows.length), report.rows.length === 1 ? 'different song' : 'different songs'),
  ] })

  const top = highlights.topSongs
  const heroLines = top.length === 1 ? wrapTitle(top[0].title, 18) : []
  const songSlide: RecapElement[] = [...frame(label, top.length === 1 ? 'Song of the period' : 'Top songs')]
  if (top.length === 1) {
    heroLines.forEach((line, i) => songSlide.push(text(W / 2, 560 + i * 130, line, 110, C.accent, { weight: 'bold', align: 'center' })))
    songSlide.push(text(W / 2, 560 + heroLines.length * 130 + 30, top[0].artist || 'Unknown artist', 48, C.text, { align: 'center' }))
    songSlide.push(text(W / 2, 560 + heroLines.length * 130 + 200, `Performed ${top[0].count} ${top[0].count === 1 ? 'time' : 'times'}`, 64, C.muted, { align: 'center' }))
  } else {
    top.slice(0, 4).forEach((row, i) => songSlide.push(text(W / 2, 480 + i * 150, shorten(row.title, 40), 72, C.accent, { weight: 'bold', align: 'center' })))
    songSlide.push(text(W / 2, 480 + Math.min(top.length, 4) * 150 + 40, `Each performed ${top[0].count} times`, 52, C.muted, { align: 'center' }))
  }
  slides.push({ id: 'song', elements: songSlide })

  const seven = report.rows.slice(0, 7)
  const maxCount = seven[0].count
  const topSlide: RecapElement[] = [...frame(label, 'Top 7 songs')]
  seven.forEach((row, i) => {
    const y = 300 + i * 135
    topSlide.push(text(PAD, y + 50, String(i + 1), 60, C.accent, { weight: 'bold', maxWidth: 70 }))
    topSlide.push(text(PAD + 90, y + 38, row.title, 40, C.text, { weight: 'bold', maxWidth: INNER - 220 }))
    if (row.artist) topSlide.push(text(PAD + 90, y + 78, row.artist, 28, C.muted, { maxWidth: INNER - 220 }))
    topSlide.push(rect(PAD + 90, y + 96, Math.max(24, Math.round((INNER - 220) * row.count / maxCount)), 14, C.accent, 7))
    topSlide.push(text(W - PAD, y + 50, `${row.count}×`, 48, C.text, { weight: 'bold', align: 'right', maxWidth: 120 }))
  })
  slides.push({ id: 'top', elements: topSlide })

  const showMonths = report.months.length >= 2
  if (highlights.favoriteKey || showMonths) {
    const keys: RecapElement[] = [...frame(label, 'Keys and activity')]
    if (highlights.favoriteKey) {
      keys.push(rect(PAD, 300, showMonths ? INNER / 2 - 15 : INNER, 240, C.panel, 28))
      keys.push(text(PAD + 40, 385, 'Favorite key', 34, C.muted, { maxWidth: INNER / 2 - 80 }))
      keys.push(text(PAD + 40, 500, highlights.favoriteKey, 110, C.accent, { weight: 'bold', maxWidth: INNER / 2 - 80 }))
    }
    if (highlights.mostActiveMonth !== null && showMonths) {
      keys.push(rect(PAD + INNER / 2 + 15, 300, INNER / 2 - 15, 240, C.panel, 28))
      keys.push(text(PAD + INNER / 2 + 55, 385, 'Most active month', 34, C.muted, { maxWidth: INNER / 2 - 95 }))
      keys.push(text(PAD + INNER / 2 + 55, 490, MONTH_NAMES[highlights.mostActiveMonth - 1], 64, C.accent, { weight: 'bold', maxWidth: INNER / 2 - 95 }))
    }
    if (showMonths) {
      const most = Math.max(...report.months.map(m => m.songsPerformed))
      const slot = INNER / report.months.length
      const barW = Math.min(70, slot * 0.6)
      keys.push(text(PAD, 660, 'Songs performed each month', 36, C.text, { weight: 'bold' }))
      report.months.forEach((m, i) => {
        const h = Math.max(10, Math.round(420 * m.songsPerformed / most))
        const x = PAD + slot * i + (slot - barW) / 2
        keys.push(rect(x, 1180 - h, barW, h, C.accent, 10))
        keys.push(text(x + barW / 2, 1150 - h, String(m.songsPerformed), 30, C.text, { align: 'center', maxWidth: slot }))
        keys.push(text(x + barW / 2, 1230, MONTH_NAMES[m.month - 1].slice(0, 3), 28, C.muted, { align: 'center', maxWidth: slot }))
      })
    }
    slides.push({ id: 'keys', elements: keys })
  }

  if (highlights.newSongs.length > 0) {
    const fresh: RecapElement[] = [...frame(label, 'New songs')]
    const shown = highlights.newSongs.slice(0, 7)
    shown.forEach((row, i) => fresh.push(text(PAD, 360 + i * 105, songLine(row), 46, i % 2 ? C.text : C.accent, { weight: 'bold' })))
    if (highlights.newSongs.length > shown.length) fresh.push(text(PAD, 360 + shown.length * 105, `and ${highlights.newSongs.length - shown.length} more`, 38, C.muted))
    slides.push({ id: 'new', elements: fresh })
  }

  slides[slides.length - 1].elements.push(...footer(closing))
  return slides
}
