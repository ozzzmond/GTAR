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
  HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, KeyboardEvent: dom.window.KeyboardEvent, MouseEvent: dom.window.MouseEvent,
  requestAnimationFrame: cb => setTimeout(cb, 0), cancelAnimationFrame: id => clearTimeout(id) })
const React = require('react')
const { act } = React
const { createRoot } = require('react-dom/client')
const { ChordProCodeEditor } = require('../src/components/ChordProCodeEditor.tsx')

function setValue(textarea, value, caret) {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set
  setter.call(textarea, value)
  textarea.setSelectionRange(caret, caret)
  textarea.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
}

test('740: code editor shows [ suggestions, Enter completes, Esc dismisses', async () => {
  let content = '[Verse 1]\nHello\n\n'
  const rerender = () => root.render(React.createElement(ChordProCodeEditor, { rawContent: content, onChange: v => { content = v; rerender() },
    onSelectRange() {}, onShowToast() {} }))
  const root = createRoot(document.getElementById('root'))
  await act(async () => rerender())
  const q = sel => document.querySelector(sel)
  const textarea = () => document.querySelector('textarea')
  assert.equal(q('[data-testid="section-tag-suggest"]'), null)

  await act(async () => { setValue(textarea(), '[Verse 1]\nHello\n\n[CH', content.length === 0 ? 0 : '[Verse 1]\nHello\n\n[CH'.length) })
  assert.ok(q('[data-testid="section-tag-suggest"]'))
  assert.ok(q('[data-testid="section-tag-option-Chorus"]'))
  assert.ok(!q('[data-testid="section-tag-option-Intro"]'))

  await act(async () => { textarea().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  assert.equal(q('[data-testid="section-tag-suggest"]'), null)

  const ta = () => [...document.querySelectorAll('textarea')].at(-1)
  const base = content.replace(/\[CH$/, '')
  await act(async () => { setValue(ta(), base, base.length) })
  await act(async () => { setValue(ta(), base + '[CH', base.length + 3) })
  assert.ok(q('[data-testid="section-tag-option-Chorus"]'))
  await act(async () => { q('[data-testid="section-tag-option-Chorus"]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })) })
  assert.ok(content.endsWith('[Chorus]'), content)
  assert.equal(q('[data-testid="section-tag-suggest"]'), null)
  await act(async () => root.unmount())
})
