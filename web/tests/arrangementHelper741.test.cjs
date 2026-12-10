const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')

for (const ext of ['.ts', '.tsx']) {
  require.extensions[ext] = (module, filename) => module._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8').replaceAll('import.meta.env', '({DEV:false})'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText,
    filename
  )
}

const { JSDOM } = require('jsdom')
const dom = new JSDOM('<div id="root"></div>', { url: 'https://dev.gtar-web.pages.dev/' })
Object.assign(global, { window: dom.window, document: dom.window.document, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true,
  HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, MouseEvent: dom.window.MouseEvent })
const React = require('react')
const { act } = React
const { createRoot } = require('react-dom/client')
const { parseGtarSong } = require('../src/utils/songParser.ts')
const { listArrangementChoices, setArrangementDirective, resolveArrangement } = require('../src/utils/songArrangement.ts')
const { ArrangementHelperDialog } = require('../src/components/ArrangementHelperDialog.tsx')

const SONG = '{title: Test}\n{key: G}\n\n[Verse 1]\n[G]Hello\n\n[Chorus]\n[C]Sing\n\n[Verse 2]\n[G]Again\n\n[Chorus]\n[C]Sing\n'

test('741: choices number duplicate sections so the resolver accepts them', () => {
  const choices = listArrangementChoices(parseGtarSong(SONG).lines).map(c => c.label)
  assert.deepEqual(choices, ['Verse 1', 'Chorus#1', 'Verse 2', 'Chorus#2'])
  const next = setArrangementDirective(SONG, ['Verse 1', 'Chorus#1', 'Verse 2', 'Chorus#2'])
  assert.equal(resolveArrangement(next, parseGtarSong(next).lines).status, 'ready')
})

test('741: directive is inserted after the top directives, replaced in place, and removable', () => {
  const added = setArrangementDirective(SONG, ['Verse 1', 'Chorus#1'])
  assert.equal(added.split('\n')[2], '{meta: arrangement Verse 1, Chorus#1}')
  const replaced = setArrangementDirective(added, ['Verse 2'])
  assert.equal(replaced.match(/arrangement/g).length, 1)
  assert.equal(setArrangementDirective(replaced, null), SONG)
  assert.equal(setArrangementDirective(SONG, null), SONG)
})

test('741: helper dialog builds and applies an arrangement, blocks unresolved ones', async () => {
  let applied = null
  const root = createRoot(document.getElementById('root'))
  await act(async () => root.render(React.createElement(ArrangementHelperDialog, { rawContent: SONG, onApply: v => { applied = v }, onClose() {} })))
  const click = el => act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
  const apply = () => document.querySelector('[data-testid="arrangement-apply"]')
  assert.equal(apply().disabled, true)
  for (const btn of [...document.querySelectorAll('[data-testid="arrangement-add"]')].slice(0, 2)) await click(btn)
  assert.equal(apply().disabled, false)
  await click(apply())
  assert.ok(applied.includes('{meta: arrangement Verse 1, Chorus#1}'), applied)
  await act(async () => root.unmount())
})

test('741: helper shows a message when an existing directive no longer matches', async () => {
  const raw = SONG.replace('{key: G}', '{key: G}\n{meta: arrangement Verse 1, Bridge}')
  const root = createRoot(document.getElementById('root'))
  await act(async () => root.render(React.createElement(ArrangementHelperDialog, { rawContent: raw, onApply() {}, onClose() {} })))
  assert.ok(document.querySelector('[data-testid="arrangement-invalid"]').textContent.includes('Bridge'))
  assert.equal(document.querySelector('[data-testid="arrangement-apply"]').disabled, true)
  assert.ok(document.querySelector('[data-testid="arrangement-remove"]'))
  await act(async () => root.unmount())
})
