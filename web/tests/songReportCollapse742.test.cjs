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
require.extensions['.png'] = module => { module.exports = '/logo.png' }

const { JSDOM } = require('jsdom')
const dom = new JSDOM('<div id="root"></div>', { url: 'https://dev.gtar-web.pages.dev/' })
Object.assign(global, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, Event: dom.window.Event,
  IS_REACT_ACT_ENVIRONMENT: true, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, MouseEvent: dom.window.MouseEvent,
  requestAnimationFrame: cb => setTimeout(cb, 0), cancelAnimationFrame: id => clearTimeout(id) })
const React = require('react')
const { act } = React
const { createRoot } = require('react-dom/client')
const { PERFORMANCE_HISTORY_KEY } = require('../src/utils/performanceHistory.ts')
const { PerformanceReportDialog } = require('../src/components/PerformanceReportDialog.tsx')

const entry = (n, title) => ({ entryId: `e${n}`, songId: `s${n}`, title, artist: 'Artist', performanceKey: 'G', position: n, status: 'played' })
const record = (id, performedOn, titles) => ({ id, schema: 1, performedOn, recordedAt: `${performedOn}T10:00:00.000Z`, setlistId: 'l1', setlistName: 'Sunday',
  entries: titles.map((t, i) => entry(i, t)) })

test('Song Report 742: no New this period line, months and Most performed collapsed until +', async () => {
  localStorage.setItem(PERFORMANCE_HISTORY_KEY, JSON.stringify({ schema: 1, records: [
    record('r1', '2026-10-04', ['Alpha Song', 'Beta Song']),
    record('r2', '2026-11-08', ['Alpha Song', 'Gamma Song']),
  ] }))
  const root = createRoot(document.getElementById('root'))
  await act(async () => { root.render(React.createElement(PerformanceReportDialog, { onClose() {} })) })
  const q = id => document.querySelector(`[data-testid="${id}"]`)
  const click = el => act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

  assert.equal(q('song-report-new'), null)
  assert.ok(!document.body.textContent.includes('New this period'))
  assert.ok(q('song-report-highlights'))

  const monthToggle = q('song-report-month-toggle-10')
  assert.equal(monthToggle.getAttribute('aria-expanded'), 'false')
  assert.ok(!document.body.textContent.includes('Beta Song'))
  await click(monthToggle)
  assert.equal(monthToggle.getAttribute('aria-expanded'), 'true')
  assert.ok(document.body.textContent.includes('Beta Song'))
  await click(monthToggle)
  assert.ok(!document.body.textContent.includes('Beta Song'))

  const performedToggle = q('song-report-performed-toggle')
  assert.equal(performedToggle.getAttribute('aria-expanded'), 'false')
  assert.equal(q('song-report-performed'), null)
  await click(performedToggle)
  assert.ok(q('song-report-performed'))
  assert.ok(document.body.textContent.includes('Gamma Song'))
  await act(async () => root.unmount())
})
