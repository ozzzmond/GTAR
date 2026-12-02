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
const { projectLyrics, matchLiveLyrics, matchLiveLyricRanges, lyricTokens, resolveLiveLyricSection } = require('../src/utils/liveLyrics.ts')
const { parseGtarSong } = require('../src/utils/songParser.ts')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const { SongLineRenderer } = require('../src/components/SongLineRenderer.tsx')
const { chartSectionSteps, resolvePositionSection, sectionChordLineIds } = require('../src/utils/presentationPosition.ts')
const { presentationStructure, buildUrl, activePath } = require('../src/extensions/propresenter-follower/index.ts')

// Synthetic song shaped like a repeated bridge: same words in Bridge 1 and Bridge 2, different chords.
const chart = ['{title: Synthetic}', '{key: C}', '{original_key: C}', '{comment: Intro}', 'C G', '{comment: Verse 1}', 'C', 'Alpha beta gamma',
  '{comment: Bridge 1}', 'C', 'Shared words here', '{comment: Bridge 2}', 'F', 'Shared words here', '{comment: Turnaround}', 'C G',
  '{comment: back to Bridge 1}', 'C', '{comment: back to Bridge 2}', 'F'].join('\n')
const uuid = '86f5a1b2-0000-4000-8000-000000000001'
const names = ['Intro', 'Verse 1', 'Bridge 1', 'Bridge 2', 'Turnaround', 'Bridge 1', 'Bridge 2']
const texts = [[''], ['Alpha beta gamma'], ['Shared words here'], ['Shared words here'], [''], ['Shared words here'], ['Shared words here']]
const structure = { presentationUuid: uuid, groups: names.map((name, i) => ({ name, slides: texts[i] })) }
const steps = chartSectionSteps(parseGtarSong(chart, 0).lines)
const header = i => steps[i].headerLineId

test('chart steps keep repeats as their own positions', () => {
  assert.deepEqual(steps.map(step => step.name), ['intro', 'verse 1', 'bridge 1', 'bridge 2', 'turnaround', 'bridge 1', 'bridge 2'])
})
test('slide index picks the right occurrence even when lyrics are identical', () => {
  const at = (index, text) => resolvePositionSection(structure, uuid, index, text, steps)?.sectionLineId
  assert.equal(at(2, 'Shared words here'), header(2))
  assert.equal(at(3, 'Shared words here'), header(3))
  assert.equal(at(5, 'Shared words here'), header(5))
  assert.equal(at(6, 'Shared words here'), header(6))
  assert.equal(at(4, ''), header(4))
  assert.equal(at(0, ''), header(0))
})
test('repeat markers point back to the nearest earlier full section', () => {
  assert.equal(steps[5].repeatOfLineId, steps[2].headerLineId)
  assert.equal(steps[6].repeatOfLineId, steps[3].headerLineId)
  assert.equal(steps[2].repeatOfLineId, undefined)
  assert.equal(resolvePositionSection(structure, uuid, 5, 'Shared words here', steps).repeatOfLineId, steps[2].headerLineId)
})
test('fails neutral on mismatch: text, uuid, count, names, null or out-of-range index', () => {
  const r = (s, id, index, text, st = steps) => resolvePositionSection(s, id, index, text, st)
  assert.equal(r(structure, uuid, 2, 'Other words'), null)
  assert.equal(r(structure, 'ffffffff-0000-4000-8000-000000000002', 2, 'Shared words here'), null)
  assert.equal(r(structure, uuid, null, 'Shared words here'), null)
  assert.equal(r(structure, uuid, 7, ''), null)
  assert.equal(r(undefined, uuid, 2, 'Shared words here'), null)
  assert.equal(r({ ...structure, groups: structure.groups.slice(0, 6) }, uuid, 2, 'Shared words here'), null)
  assert.equal(r({ ...structure, groups: structure.groups.map((g, i) => i === 3 ? { ...g, name: 'Chorus' } : g) }, uuid, 2, 'Shared words here'), null)
})
test('structure projection drops notes and refuses disabled or malformed slides', () => {
  const body = { presentation: { id: { uuid }, groups: [{ name: 'Intro', color: {}, slides: [{ enabled: true, text: '', notes: 'secret', label: 'x' }] }] } }
  assert.deepEqual(presentationStructure(body, uuid), { presentationUuid: uuid, groups: [{ name: 'Intro', slides: [''] }] })
  assert.equal(presentationStructure({ presentation: { ...body.presentation, groups: [{ name: 'Intro', slides: [{ enabled: false, text: '' }] }] } }, uuid), null)
  assert.equal(presentationStructure(body, 'ffffffff-0000-4000-8000-000000000002'), null)
  assert.equal(presentationStructure({ presentation: {} }, uuid), null)
  assert.equal(buildUrl('192.168.1.2', activePath), 'http://192.168.1.2:1025/v1/presentation/active')
  assert.throws(() => buildUrl('192.168.1.2', '/v1/presentation/other'))
})

test('lyric-free section highlights only its own chord lines', () => {
  const lines = parseGtarSong(chart, 0).lines
  const ids = [...sectionChordLineIds(lines, header(4))]
  assert.ok(ids.length > 0)
  assert.ok(ids.every(id => id > header(4) && id < header(5) && ['CHORD_ROW', 'CHORD_PRO'].includes(lines[id].type)))
  assert.equal(sectionChordLineIds(lines, header(2)).size > 0, true)
})

test('same lyric twice in one group reports the slide occurrence', () => {
  const twice = { presentationUuid: uuid, groups: [{ name: 'Intro', slides: ['A b c', 'x y z', 'a b c!'] }] }
  const step = [{ name: 'intro', headerLineId: 0 }]
  const at = index => resolvePositionSection(twice, uuid, index, 'a b c', step)?.occurrence
  assert.deepEqual(at(0), { rank: 0, total: 2 })
  assert.deepEqual(at(2), { rank: 1, total: 2 })
  assert.deepEqual(resolvePositionSection(twice, uuid, 1, 'x y z', step).occurrence, { rank: 0, total: 1 })
})

test('a chord-only line carries the live highlight marker, and only when active', () => {
  const lines = parseGtarSong(chart, 0).lines
  const ids = sectionChordLineIds(lines, header(4))
  const html = active => renderToStaticMarkup(React.createElement(SongLineRenderer, { lines, fontSizePx: 24, activeLineIds: active }))
  const marked = html(ids).match(/data-live-lyric="true"/g) ?? []
  assert.equal(marked.length, ids.size)
  assert.equal(html(new Set()).includes('data-live-lyric'), false)
})
