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
const { PresentationCheckPanel } = require('../src/extensions/host/PresentationCheckPanel.tsx')

const entry = (index, songId, title) => ({ index, entryId: `e${index}`, songId, title, artist: '', chart: '{title: x}', eligible: true })
const setlist = { id: 1, entries: [entry(0, 'a', 'First'), entry(1, 'b', 'Second')] }
const host = { requestPresentationCheck: () => Promise.resolve(null) }
const html = props => renderToStaticMarkup(React.createElement(PresentationCheckPanel, { host, setlist, connected: true, ...props }))

test('without an active setlist the panel explains and offers no check', () => {
  const out = html({ setlist: null })
  assert.match(out, /pp-check-no-setlist/)
  assert.doesNotMatch(out, /pp-check-run/)
})

test('active setlist songs are listed and the open song is preselected', () => {
  const out = html({ currentSongId: 'b' })
  assert.match(out, /1\. First/)
  assert.match(out, /<option value="e1" selected="">2\. Second/)
})

test('Check is disabled until the extension is connected', () => {
  assert.match(html({ connected: false }), /data-testid="pp-check-run"[^>]*disabled=""/)
  assert.doesNotMatch(html({ connected: true }), /data-testid="pp-check-run"[^>]*disabled=""/)
})
