const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), ts = require('typescript')
const Module = require('node:module'), resolve = Module._resolveFilename
Module._resolveFilename = function(request, parent, ...args) {
  try { return resolve.call(this, request, parent, ...args) } catch (error) {
    if (request.startsWith('.') && parent) for (const ext of ['.ts', '.tsx', '/index.ts']) {
      const file = path.resolve(path.dirname(parent.filename), request + ext)
      if (fs.existsSync(file)) return file
    }
    throw error
  }
}
for (const ext of ['.ts', '.tsx']) require.extensions[ext] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8').replaceAll('import.meta.env', '({DEV:false})'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, filename)
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const { parseGtarSong } = require('../src/utils/songParser.ts')
const { SongLineRenderer } = require('../src/components/SongLineRenderer.tsx')
const { normalizeBackupSong } = require('../src/utils/jsonBackup.ts')
const {
  parseArrangementDirective, resolveArrangement, initialArrangementCursor, stepArrangementCursor, arrangementPositionLabel, MAX_ARRANGEMENT_STEPS,
} = require('../src/utils/songArrangement.ts')

// Synthetic chart: each section written once; the arrangement repeats Chorus, Turnaround and the bridges.
const body = ['{title: Synthetic Arrangement}', '{key: C}', '{original_key: C}',
  '{comment: Intro}', 'C G', '{comment: Verse 1}', 'C', 'Alpha beta', '{comment: Chorus}', 'F', 'Gamma delta',
  '{comment: Verse 2}', 'C', 'Epsilon', '[Turnaround]', 'C G', '{comment: Bridge 1}', 'Am', 'Zeta', '{comment: Bridge 2}', 'Dm', 'Eta']
const order = 'Intro, Verse 1, Chorus, Verse 2, Chorus, Turnaround, Bridge 1, Bridge 2, Chorus, Turnaround, Bridge 1, Bridge 2, Chorus'
const chart = [...body.slice(0, 3), `{meta: arrangement ${order}}`, ...body.slice(3)].join('\n')
const lines = parseGtarSong(chart, 0).lines
const headerOf = title => lines.findIndex(line => line.type === 'SECTION_HEADER' && line.title === title)

test('directive is parsed from the song text and absent songs return null', () => {
  assert.deepEqual(parseArrangementDirective(chart), order.split(', '))
  assert.equal(parseArrangementDirective(body.join('\n')), null)
  assert.deepEqual(parseArrangementDirective('{META: Arrangement  A ,B,, C }'), ['A', 'B', 'C'])
})

test('repeated occurrences resolve to the same header but keep their own positions', () => {
  const result = resolveArrangement(chart, lines)
  assert.equal(result.status, 'ready')
  assert.equal(result.steps.length, 13)
  const chorus = headerOf('Chorus')
  assert.deepEqual(result.steps.map((step, i) => step.headerLineId === chorus ? i : -1).filter(i => i >= 0), [2, 4, 8, 12])
  assert.equal(result.steps[5].headerLineId, headerOf('Turnaround'))
})

test('cursor walks arrangement order and clamps at both ends', () => {
  const { steps } = resolveArrangement(chart, lines)
  let cursor = initialArrangementCursor(steps, lines)
  assert.equal(cursor, 0, 'Intro is the first header, already on screen')
  cursor = 4 // 05 Chorus
  cursor = stepArrangementCursor(cursor, 1, steps.length); assert.equal(steps[cursor].label, 'Turnaround')
  cursor = stepArrangementCursor(cursor, 1, steps.length); assert.equal(steps[cursor].label, 'Bridge 1')
  cursor = stepArrangementCursor(cursor, -1, steps.length); assert.equal(cursor, 5)
  assert.equal(stepArrangementCursor(12, 1, 13), 12)
  assert.equal(stepArrangementCursor(0, -1, 13), 0)
  assert.equal(stepArrangementCursor(-1, -1, 13), -1)
  assert.equal(stepArrangementCursor(-1, 1, 13), 0)
  assert.equal(arrangementPositionLabel(6, 13), '07/13')
  assert.equal(arrangementPositionLabel(-1, 13), null)
})

test('arrangement that does not start at the first header waits for the first Page Down', () => {
  const text = chart.replace(`arrangement ${order}`, 'arrangement Verse 1, Chorus')
  const { steps } = resolveArrangement(text, lines)
  assert.equal(initialArrangementCursor(steps, lines), -1)
})

test('labels match case and colon insensitively; unknown labels turn the arrangement off', () => {
  assert.equal(resolveArrangement(chart.replace(order, 'intro, VERSE 1:, chorus'), lines).status, 'ready')
  const missing = resolveArrangement(chart.replace(order, 'Intro, Pre-Chorus'), lines)
  assert.equal(missing.status, 'invalid')
  assert.match(missing.reason, /Pre-Chorus/)
  assert.equal(resolveArrangement(chart.replace(`{meta: arrangement ${order}}`, '{meta: arrangement }'), lines).status, 'invalid')
  const tooMany = Array.from({ length: MAX_ARRANGEMENT_STEPS + 1 }, () => 'Chorus').join(', ')
  assert.equal(resolveArrangement(chart.replace(order, tooMany), lines).status, 'invalid')
})

test('identical labels are never merged: duplicates need an ordinal', () => {
  const dup = ['{meta: arrangement Chorus, Verse}', '{comment: Chorus}', 'One', '{comment: Verse}', 'Two', '{comment: Chorus}', 'Three'].join('\n')
  const dupLines = parseGtarSong(dup, 0).lines
  const ambiguous = resolveArrangement(dup, dupLines)
  assert.equal(ambiguous.status, 'invalid')
  assert.match(ambiguous.reason, /Chorus#1/)
  const fixed = resolveArrangement(dup.replace('Chorus, Verse', 'Chorus#2, Verse, Chorus#1'), dupLines)
  assert.equal(fixed.status, 'ready')
  const chorusHeaders = dupLines.map((line, i) => line.type === 'SECTION_HEADER' && line.title === 'Chorus' ? i : -1).filter(i => i >= 0)
  assert.deepEqual(fixed.steps.map(step => step.headerLineId), [chorusHeaders[1], dupLines.findIndex(l => l.title === 'Verse'), chorusHeaders[0]])
  assert.equal(resolveArrangement(dup.replace('Chorus, Verse', 'Chorus#3'), dupLines).status, 'invalid')
})

test('"Back to X" headers are repeat markers, not targets', () => {
  const text = ['{meta: arrangement Chorus, Bridge, Chorus}', '{comment: Chorus}', 'One', '{comment: Bridge}', 'Two', '{comment: Back to Chorus}'].join('\n')
  const result = resolveArrangement(text, parseGtarSong(text, 0).lines)
  assert.equal(result.status, 'ready')
  assert.equal(result.steps[0].headerLineId, result.steps[2].headerLineId)
})

test('transposing does not move arrangement targets', () => {
  const a = resolveArrangement(chart, parseGtarSong(chart, 0).lines)
  const b = resolveArrangement(chart, parseGtarSong(chart, 5).lines)
  assert.deepEqual(a.steps, b.steps)
})

test('directive is never rendered on stage and survives backup normalisation', () => {
  const html = renderToStaticMarkup(React.createElement(SongLineRenderer, { lines, fontSizePx: 16 }))
  assert.doesNotMatch(html, /arrangement/i)
  assert.equal(normalizeBackupSong({ title: 'Synthetic Arrangement', rawContent: chart }).rawContent, chart)
})

test('Stage routes Page Up/Down through the arrangement before viewport navigation', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/components/StageView.tsx'), 'utf8')
  assert.match(src, /const handlePrevSection = useCallback\(\(\) => \{\n\s+liveScroll\.controller\.pause\(\)\n\s+if \(stepArrangement\(-1\)\) return/)
  assert.match(src, /const handleNextSection = useCallback\(\(\) => \{\n\s+liveScroll\.controller\.pause\(\)\n\s+if \(stepArrangement\(1\)\) return/)
  assert.match(src, /const arrangementKey = `\$\{currentSongKey\}\|\$\{arrangementSignature\}`/, 'cursor is keyed to the song, so a song change starts over')
  assert.match(src, /arrangementCursorState\.key === arrangementKey \? arrangementCursorState\.value : arrangementStart/)
  assert.match(src, /data-testid="stage-arrangement-chip"/)
})
