const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const Module = require('node:module')
const { JSDOM } = require('jsdom')
const React = require('react')
const { act } = require('react')
const { createRoot } = require('react-dom/client')

const webRoot = path.resolve(__dirname, '..')
const origLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request.startsWith('.') && parent?.filename) {
    const base = path.resolve(path.dirname(parent.filename), request)
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')]) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        if (candidate.endsWith('.ts') || candidate.endsWith('.tsx')) {
          if (!require.extensions['.ts']) {
            for (const ext of ['.ts', '.tsx']) {
              require.extensions[ext] = (mod, filename) => {
                const source = fs.readFileSync(filename, 'utf8')
                const { outputText } = ts.transpileModule(source, {
                  fileName: filename,
                  compilerOptions: {
                    module: ts.ModuleKind.CommonJS,
                    target: ts.ScriptTarget.ES2022,
                    jsx: ts.JsxEmit.ReactJSX,
                    esModuleInterop: true,
                  },
                })
                mod._compile(outputText, filename)
              }
            }
          }
        }
        return origLoad.call(this, candidate, parent, isMain)
      }
    }
  }
  return origLoad.call(this, request, parent, isMain)
}

const { BandSyncRemoteView, BAND_SYNC_HEADER_AUTOHIDE_MS } = require('../src/components/BandSyncRemoteView.tsx')


function setupDom() {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://gtar.test', pretendToBeVisual: true })
  const keys = ['window', 'document', 'HTMLElement', 'Node', 'IS_REACT_ACT_ENVIRONMENT', 'requestAnimationFrame', 'cancelAnimationFrame']
  const prior = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  for (const [key, value] of Object.entries({
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  })) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  dom.window.HTMLElement.prototype.scrollTo = function (v) { this.scrollTop = v.top }
  return {
    dom,
    teardown() {
      dom.window.close()
      for (const [key, descriptor] of prior) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else delete globalThis[key]
      }
    },
  }
}

function makeView(overrides = {}) {
  const stateOverrides = overrides.state ?? {}
  const base = {
    roomCode: 'ABCDEFGH',
    sequence: 1,
    revoked: false,
    awaitingSnapshot: false,
    leaderOnline: true,
    content: {
      contentHash: 'a'.repeat(64),
      snapshot: {
        songId: 'song-1',
        displayTitle: 'Way Maker',
        lines: [
          { type: 'LYRIC', lyrics: 'You are here moving in our midst' },
          { type: 'LYRIC', lyrics: 'I know You go before' },
          { type: 'LYRIC', lyrics: 'Way maker miracle worker' },
        ],
        chordsVisible: true,
        transpose: { offset: 0, effectiveKey: 'E' },
        position: { lineIndex: 1 },
        scroll: { top: 0, fraction: 0 },
        mode: { columns: 1, notation: 'chords' },
      },
    },
    state: {
      songId: 'song-1',
      contentHash: 'a'.repeat(64),
      displayTitle: 'Way Maker',
      transposeOffset: 0,
      effectiveKey: 'E',
      chordsVisible: true,
      setlist: { id: 'set-1', index: 0, count: 3 },
      lineIndex: 1,
      scrollFraction: 0,
      autoscroll: { on: false, speed: 10 },
      notation: 'chords',
      activeLineIds: [1],
      ...stateOverrides,
    },
  }
  return { ...base, ...overrides, state: base.state }
}

// #674 / #668 review: a pinned (disconnected/revoked) header must reserve its own height so the opening lyrics at scrollTop 0 stay readable.
test('#674 immersive pinned header (leader offline or session revoked) takes layout space instead of overlaying the first lyric', async () => {
  const { dom, teardown } = setupDom()
  const root = createRoot(dom.window.document.getElementById('root'))
  const q = s => dom.window.document.querySelector(s)
  try {
    await act(async () => root.render(React.createElement(BandSyncRemoteView, { view: makeView() })))
    await act(async () => q('button').click())
    assert.equal(q('section').getAttribute('data-immersive'), 'true')
    assert.match(q('[data-testid="band-sync-header"]').className, /\babsolute\b/, 'transient online header may overlay')

    for (const view of [makeView({ sequence: 2, leaderOnline: false }), makeView({ sequence: 3, leaderOnline: false, revoked: true })]) {
      await act(async () => root.render(React.createElement(BandSyncRemoteView, { view })))
      const header = q('[data-testid="band-sync-header"]')
      assert.ok(header, 'pinned header stays visible')
      assert.doesNotMatch(header.className, /\babsolute\b/, 'pinned header must be in flow so the viewport shrinks below it')
      assert.equal(header.nextElementSibling, q('[data-testid="band-sync-viewport"]'))
      assert.doesNotMatch(q('[data-testid="band-sync-viewport"]').getAttribute('style') || '', /safe-area-inset-top/, 'header already covers the top inset')
    }
  } finally {
    await act(async () => root.unmount())
    teardown()
  }
})
