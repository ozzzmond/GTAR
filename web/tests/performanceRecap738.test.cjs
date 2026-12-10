// #738 GTAR Recap: period (quarter), slide content, text fitting, no network, deterministic.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

for (const ext of ['.ts', '.tsx']) {
  require.extensions[ext] = (module, filename) => module._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8').replaceAll('import.meta.env', '({DEV:false})'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText,
    filename
  )
}
require.extensions['.png'] = module => { module.exports = '/logo.png' }

const { buildSongReport, dateInPeriod } = require('../src/utils/performanceReport.ts')
const recap = require('../src/utils/performanceRecap.ts')
const render = require('../src/utils/recapRender.ts')
const { performancesToCsv, performanceCsvFileName } = require('../src/utils/performanceCsv.ts')

const entry = (n, title, artist, key, status = 'played') => ({ entryId: `e${n}`, songId: `s-${title}`, title, artist, performanceKey: key, position: n, status })
const rec = (id, on, entries) => ({ id, schema: 1, performedOn: on, recordedAt: `${on}T01:00:00Z`, setlistId: 'sl', setlistName: 'Sunday', entries })
const records = [
  rec('1', '2027-01-03', [entry(0, 'Amazing Grace', 'Traditional', 'G'), entry(1, 'Still', 'Hillsong', 'D')]),
  rec('2', '2027-01-10', [entry(0, 'Amazing Grace', 'Traditional', 'G'), entry(1, 'Goodness of God', 'Bethel', 'A')]),
  rec('3', '2027-02-07', [entry(0, 'Amazing Grace', 'Traditional', 'G'), entry(1, 'Still', 'Hillsong', 'D', 'skipped')]),
  rec('4', '2027-04-04', [entry(0, 'Way Maker', 'Sinach', 'E'), entry(1, 'Amazing Grace', 'Traditional', 'G')]),
]

test('dateInPeriod handles year, quarter and month', () => {
  assert.equal(dateInPeriod('2027-05-01'), true)
  assert.equal(dateInPeriod('2027-05-01', 2027, undefined, 2), true)
  assert.equal(dateInPeriod('2027-05-01', 2027, undefined, 1), false)
  assert.equal(dateInPeriod('2027-03-31', 2027, undefined, 1), true)
  assert.equal(dateInPeriod('2027-05-01', 2027, 5), true)
  assert.equal(dateInPeriod('2026-05-01', 2027, undefined, 2), false)
})

test('quarter report counts only that quarter and lists its months', () => {
  const q1 = buildSongReport(records, 2027, undefined, 1)
  assert.equal(q1.sessions, 3)
  assert.equal(q1.rows.find(r => r.title === 'Amazing Grace').count, 3)
  assert.equal(q1.rows.some(r => r.title === 'Way Maker'), false)
  assert.deepEqual(q1.months.map(m => m.month), [1, 2])
  assert.deepEqual(buildSongReport(records, 2027, undefined, 2).months.map(m => m.month), [4])
  assert.deepEqual(q1.highlights.newSongs.map(s => s.title).sort(), ['Amazing Grace', 'Goodness of God', 'Still'])
  assert.deepEqual(buildSongReport(records, 2027, undefined, 2).highlights.newSongs.map(s => s.title), ['Way Maker'])
})

test('CSV follows quarters', () => {
  const lines = performancesToCsv(records, 2027, undefined, 2).slice(1).trim().split('\r\n')
  assert.equal(lines.length, 3)
  assert.match(lines[1], /^2027-04-04,Sunday,1,Way Maker,Sinach,E$/)
  assert.equal(performanceCsvFileName(2027, undefined, 2), 'gtar-performances-2027-Q2.csv')
})

test('labels and file names for year, quarter and month', () => {
  assert.equal(recap.recapPeriodLabel({ year: 2027 }), '2027')
  assert.equal(recap.recapPeriodLabel({ year: 2027, quarter: 3 }), 'Q3 2027')
  assert.equal(recap.recapPeriodLabel({ year: 2027, month: 1 }), 'January 2027')
  assert.equal(recap.recapFileBase({ year: 2027, quarter: 3 }), 'gtar-recap-2027-Q3')
  assert.equal(recap.recapFileBase({ year: 2027, month: 1 }), 'gtar-recap-2027-01')
})

const textsOf = slide => slide.elements.filter(e => e.type === 'text').map(e => e.text)

test('no performed songs gives no slides', () => {
  assert.deepEqual(recap.buildRecapSlides(buildSongReport(records, 2027, 12), { year: 2027, month: 12 }), [])
})

test('year recap: cover, song of the year, top songs, new songs, closing line', () => {
  const slides = recap.buildRecapSlides(buildSongReport(records, 2027), { year: 2027 })
  assert.deepEqual(slides.map(s => s.id), ['cover', 'song', 'top', 'new'])
  const cover = textsOf(slides[0])
  assert.ok(cover.includes('2027') && cover.includes('4') && cover.includes('worship services'))
  assert.ok(textsOf(slides[1]).includes('Amazing Grace'))
  assert.ok(textsOf(slides[1]).includes('Performed 4 times'))
  const top = textsOf(slides[2])
  assert.ok(top.includes('Traditional') && top.includes('4×'))
  assert.ok(textsOf(slides[3]).includes('See you in 2028!'))
  const size = (slide, value) => slide.elements.find(e => e.type === 'text' && e.text === value).size
  assert.ok(size(slides[0], 'GTAR RECAP') > size(slides[0], '2027'))
  assert.ok(size(slides[1], 'GTAR RECAP') > size(slides[1], '2027'))
  assert.equal(textsOf(slides[0]).includes('See you in 2028!'), false)
})

test('no keys slide; month and quarter recaps end with the closing line; slides are deterministic; palette is used', () => {
  const jan = recap.buildRecapSlides(buildSongReport(records, 2027, 1), { year: 2027, month: 1 })
  assert.equal(jan.some(s => s.id === 'keys'), false)
  assert.ok(textsOf(jan[jan.length - 1]).includes('See you next time!'))
  const q1 = recap.buildRecapSlides(buildSongReport(records, 2027, undefined, 1), { year: 2027, quarter: 1 })
  assert.deepEqual(recap.buildRecapSlides(buildSongReport([...records].reverse(), 2027, undefined, 1), { year: 2027, quarter: 1 }), q1)
  const themed = recap.buildRecapSlides(buildSongReport(records, 2027), { year: 2027 }, { background: '#010203', panel: '#040506', accent: '#070809', text: '#0a0b0c', muted: '#0d0e0f' })
  assert.equal(themed[0].elements[0].fill, '#010203')
  assert.equal(JSON.stringify(themed).includes('#1a1408'), false)
})

test('top 7 only, skipped songs never appear, long titles are wrapped or shortened', () => {
  const many = [rec('m', '2027-06-06', Array.from({ length: 9 }, (_, i) => entry(i, `Song ${i + 1}`, 'A', 'C')))]
  const top = recap.buildRecapSlides(buildSongReport(many, 2027), { year: 2027 }).find(s => s.id === 'top')
  assert.equal(textsOf(top).filter(t => /^Song \d$/.test(t)).length, 7)
  assert.equal(textsOf(recap.buildRecapSlides(buildSongReport(records, 2027), { year: 2027 }).find(s => s.id === 'new')).some(t => /Still/.test(t)), true)
  assert.deepEqual(recap.wrapTitle('Goodness of God', 18), ['Goodness of God'])
  const lines = recap.wrapTitle('How Great Is Our God Forever And Ever Amen Amen', 18)
  assert.equal(lines.length, 2)
  assert.ok(lines.every(l => l.length <= 18))
  assert.match(lines[1], /…$/)
})

test('renderer: shrinks text to fit, cuts with an ellipsis, draws every element inside the slide', () => {
  const calls = []
  const ctx = {
    fillStyle: '', font: '', textAlign: 'left', textBaseline: 'alphabetic',
    fillRect: (...a) => calls.push(['fillRect', ...a]), fillText: (t, x, y) => calls.push(['fillText', t, x, y, ctx.font]),
    measureText: t => ({ width: t.length * Number(/(\d+)px/.exec(ctx.font)[1]) * 0.5 }),
    beginPath() {}, moveTo() {}, arcTo() {}, closePath() {}, fill: () => calls.push(['fill']),
  }
  const el = { type: 'text', x: 0, y: 0, text: 'A very long song title that cannot fit', size: 60, weight: 'bold', color: '#fff', align: 'left', maxWidth: 300 }
  const fitted = render.fitText(ctx, el)
  assert.ok(fitted.size >= 36 && fitted.size <= 60)
  assert.match(fitted.text, /…$/)
  assert.ok(ctx.measureText(fitted.text).width <= 300)
  const short = render.fitText(ctx, { ...el, text: 'Still', maxWidth: 600 })
  assert.deepEqual(short, { size: 60, text: 'Still' })
  const slides = recap.buildRecapSlides(buildSongReport(records, 2027), { year: 2027 })
  for (const slide of slides) {
    calls.length = 0
    render.drawRecapSlide(ctx, slide)
    assert.ok(calls.length >= slide.elements.length)
    for (const e of slide.elements) {
      if (e.type === 'rect') { assert.ok(e.x >= 0 && e.y >= 0 && e.x + e.w <= recap.RECAP_WIDTH && e.y + e.h <= recap.RECAP_HEIGHT, `${slide.id} rect inside slide`) }
      else assert.ok(e.y > 0 && e.y <= recap.RECAP_HEIGHT && e.x >= 0 && e.x <= recap.RECAP_WIDTH, `${slide.id} text inside slide`)
    }
  }
})

test('recap code makes no network calls', () => {
  for (const file of ['utils/performanceRecap.ts', 'utils/recapRender.ts', 'components/RecapDialog.tsx']) {
    const source = fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8')
    assert.doesNotMatch(source, /\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon/, file)
  }
})
