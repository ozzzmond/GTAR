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
const { comparePresentation } = require('../src/utils/presentationCheck.ts')

// Synthetic song: Bridge 1 and Bridge 2 share words, repeats use "back to", Intro and Turnaround have chords only.
const chart = ['{title: Synthetic}', '{comment: Intro}', 'C G', '{comment: Verse 1}', 'C', "Alpha beta gamma", 'Delta epsilon',
  '{comment: Bridge 1}', 'C', 'Shared words here', '{comment: Bridge 2}', 'F', 'Shared words here', '{comment: Turnaround}', 'C G',
  '{comment: back to Bridge 1}', '{comment: back to Bridge 2}'].join('\n')
const g = (name, ...texts) => ({ name, slides: texts.map(text => ({ text, enabled: true })) })
const good = () => [g('Intro', ''), g('Verse 1', 'Alpha beta gamma..', 'Delta epsilon'), g('Bridge 1', 'Shared words here'), g('Bridge 2', 'Shared words here'),
  g('Turnaround', ''), g('Bridge 1', 'Shared words here'), g('Bridge 2', 'Shared words here')]
const data = groups => ({ presentationUuid: 'u', title: 'Synthetic', groups })
const run = groups => comparePresentation(chart, data(groups), 'Synthetic')

test('matching chart and presentation will apply, with start indexes and blank rows', () => {
  const result = run(good())
  assert.equal(result.willApply, true)
  assert.deepEqual(result.problems, [])
  assert.deepEqual(result.rows.map(row => row.startIndex), [0, 1, 3, 4, 5, 6, 7])
  assert.deepEqual(result.rows.map(row => row.lyrics), ['blank', 'ok', 'ok', 'ok', 'blank', 'ok', 'ok'])
  assert.equal(result.titleMismatch, false)
})
test('group count mismatch is reported and blocks position matching', () => {
  const result = run(good().slice(0, 6))
  assert.equal(result.willApply, false)
  assert.deepEqual(result.problems.find(p => p.kind === 'count'), { kind: 'count', chart: 7, slides: 6 })
  assert.equal(result.rows.at(-1).groupName, null)
})
test('a differently named group is reported with its position', () => {
  const groups = good(); groups[3] = g('Chorus', 'Shared words here')
  const result = run(groups)
  assert.equal(result.willApply, false)
  assert.deepEqual(result.problems, [{ kind: 'name', position: 4, chart: 'Bridge 2', group: 'Chorus' }])
})
test('a changed lyric word is a lyrics difference only and still allows position matching', () => {
  const groups = good(); groups[1] = g('Verse 1', 'Alpha beta gammas', 'Delta epsilon')
  const result = run(groups)
  assert.equal(result.willApply, true)
  assert.deepEqual(result.rows[1].diff, { word: 3, chart: 'gamma', slide: 'gammas', chartWords: 5, slideWords: 5 })
  assert.equal(result.rows[1].lyrics, 'diff')
})
test('punctuation, case and spacing never count as differences', () => {
  const groups = good(); groups[1] = g('verse 1', "  ALPHA, beta;  gamma...\n", 'delta   EPSILON!')
  assert.equal(run(groups).rows[1].lyrics, 'ok')
})
test('a disabled slide blocks position matching', () => {
  const groups = good(); groups[2] = { name: 'Bridge 1', slides: [{ text: 'Shared words here', enabled: false }] }
  const result = run(groups)
  assert.equal(result.willApply, false)
  assert.ok(result.problems.some(p => p.kind === 'disabled'))
})
test('lyrics in a chord-only chart section are flagged as a lyrics difference', () => {
  const groups = good(); groups[0] = g('Intro', 'Words in a blank section')
  const row = run(groups).rows[0]
  assert.equal(row.lyrics, 'diff')
  assert.equal(row.diff.chartWords, 0)
})
test('a presentation title that differs from the song is flagged', () => {
  assert.equal(comparePresentation(chart, { ...data(good()), title: 'Another Song' }, 'Synthetic').titleMismatch, true)
  assert.equal(comparePresentation(chart, { ...data(good()), title: '  synthetic ' }, 'Synthetic').titleMismatch, false)
})
test('a back-to marker with no earlier section is reported as having no target', () => {
  const lonely = '{comment: Intro}\nC\n{comment: back to Chorus}'
  const result = comparePresentation(lonely, data([g('Intro', ''), g('Chorus', '')]), 'x')
  assert.equal(result.rows[1].lyrics, 'no-target')
})
