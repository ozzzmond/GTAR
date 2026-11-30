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
const { createBandSyncScroll } = require('../src/utils/bandSyncScroll.ts')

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

test('immersive header auto-hides after idle and reveals on tap without affecting non-fullscreen mode', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { dom, teardown } = setupDom()
  let fsRequested = 0
  dom.window.document.documentElement.requestFullscreen = () => { fsRequested++; return Promise.resolve() }
  const root = createRoot(dom.window.document.getElementById('root'))
  const section = () => dom.window.document.querySelector('section')
  const header = () => dom.window.document.querySelector('[data-testid="band-sync-header"]')
  const btn = () => dom.window.document.querySelector('button')

  try {
    await act(async () => root.render(React.createElement(BandSyncRemoteView, { view: makeView() })))
    assert.equal(section().getAttribute('data-immersive'), 'false')
    assert.ok(header())

    // Non-immersive never auto-hides
    await act(async () => { t.mock.timers.tick(BAND_SYNC_HEADER_AUTOHIDE_MS + 1000) })
    assert.ok(header())
    assert.equal(fsRequested, 0)

    // Enter immersive manually
    await act(async () => btn().click())
    assert.equal(fsRequested, 1)
    assert.equal(section().getAttribute('data-immersive'), 'true')
    assert.equal(section().getAttribute('data-controls-visible'), 'true')
    assert.ok(header())
    assert.equal(btn().textContent.trim(), 'Exit full screen')

    // Auto-hides after BAND_SYNC_HEADER_AUTOHIDE_MS
    await act(async () => { t.mock.timers.tick(BAND_SYNC_HEADER_AUTOHIDE_MS) })
    assert.equal(section().getAttribute('data-controls-visible'), 'false')
    assert.equal(header(), null)

    // Tap reveals header and Exit full screen button, then auto-hides again
    await act(async () => section().click())
    assert.equal(section().getAttribute('data-controls-visible'), 'true')
    assert.ok(header())
    assert.equal(btn().textContent.trim(), 'Exit full screen')

    await act(async () => { t.mock.timers.tick(BAND_SYNC_HEADER_AUTOHIDE_MS) })
    assert.equal(section().getAttribute('data-controls-visible'), 'false')
    assert.equal(header(), null)

    // Tap to reveal and exit manually
    await act(async () => section().click())
    await act(async () => btn().click())
    assert.equal(section().getAttribute('data-immersive'), 'false')
    assert.ok(header())
  } finally {
    await act(async () => root.unmount())
    teardown()
  }
})

test('connection offline/revoked state reveals header immediately, never auto-hides while offline, and auto-hides after reconnect', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { dom, teardown } = setupDom()
  const root = createRoot(dom.window.document.getElementById('root'))
  const section = () => dom.window.document.querySelector('section')
  const header = () => dom.window.document.querySelector('[data-testid="band-sync-header"]')
  const btn = () => dom.window.document.querySelector('button')

  try {
    await act(async () => root.render(React.createElement(BandSyncRemoteView, { view: makeView() })))
    await act(async () => btn().click())
    await act(async () => { t.mock.timers.tick(BAND_SYNC_HEADER_AUTOHIDE_MS) })
    assert.equal(header(), null)

    // Leader goes offline -> header immediately appears and stays pinned
    await act(async () => root.render(React.createElement(BandSyncRemoteView, { view: makeView({ sequence: 2, leaderOnline: false }) })))
    assert.equal(section().getAttribute('data-controls-visible'), 'true')
    assert.ok(header())
    assert.match(header().textContent, /Leader offline/)

    await act(async () => { t.mock.timers.tick(BAND_SYNC_HEADER_AUTOHIDE_MS * 3) })
    assert.equal(section().getAttribute('data-controls-visible'), 'true')
    assert.ok(header())

    // Leader reconnects -> header stays visible briefly, then auto-hides
    await act(async () => root.render(React.createElement(BandSyncRemoteView, { view: makeView({ sequence: 3, leaderOnline: true }) })))
    assert.equal(section().getAttribute('data-controls-visible'), 'true')
    assert.match(header().textContent, /Following leader/)

    await act(async () => { t.mock.timers.tick(BAND_SYNC_HEADER_AUTOHIDE_MS) })
    assert.equal(section().getAttribute('data-controls-visible'), 'false')
    assert.equal(header(), null)

    // Revoked session stays visible
    await act(async () => root.render(React.createElement(BandSyncRemoteView, { view: makeView({ sequence: 4, leaderOnline: false, revoked: true }) })))
    assert.equal(section().getAttribute('data-controls-visible'), 'true')
    assert.match(header().textContent, /Session ended/)
  } finally {
    await act(async () => root.unmount())
    teardown()
  }
})

test('createBandSyncScroll keeps active lyric comfortably below top edge across different viewport sizes', () => {
  const calls = []
  const makeViewport = (clientHeight, anchorTopInDoc) => ({
    scrollTop: 0,
    scrollHeight: 1600,
    clientHeight,
    querySelector(selector) {
      if (selector === '[data-line-index="5"]') {
        return { getBoundingClientRect: () => ({ top: anchorTopInDoc - this.scrollTop, bottom: anchorTopInDoc + 32 - this.scrollTop }) }
      }
      return null
    },
    getBoundingClientRect: () => ({ top: 0 }),
    scrollTo(value) { calls.push(value); this.scrollTop = value.top },
  })

  // Portrait iPhone-like viewport (667px): topOffset ~ 107px
  const portrait = makeViewport(667, 450)
  const ctrlPortrait = createBandSyncScroll(
    portrait,
    { frame: () => 1, cancel: () => {} },
    { getTopOffset: () => Math.round(Math.min(120, portrait.clientHeight * 0.16)) },
  )
  // Leader scrollFraction 0.6 would place scrollTop at 0.6*(1600-667)=559.8, clipping line 5 above top!
  ctrlPortrait.apply({
    songId: 's', contentHash: 'a'.repeat(64), displayTitle: 'Song', transposeOffset: 0, effectiveKey: 'E',
    chordsVisible: true, setlist: { id: null, index: 0, count: 0 },
    lineIndex: 5, activeLineIds: [5], scrollFraction: 0.6, autoscroll: { on: false, speed: 10 }, notation: 'chords',
  }, true)
  const portraitTop = calls.at(-1).top
  assert.equal(portraitTop, 450 - Math.round(667 * 0.16))
  assert.ok(450 - portraitTop >= 100, 'Active line must have comfortable top offset below top edge')

  // Landscape iPhone-like viewport (360px): proportional topOffset ~ 58px
  const landscape = makeViewport(360, 450)
  const ctrlLandscape = createBandSyncScroll(
    landscape,
    { frame: () => 1, cancel: () => {} },
    { getTopOffset: () => Math.round(Math.min(120, landscape.clientHeight * 0.16)) },
  )
  ctrlLandscape.apply({
    songId: 's', contentHash: 'a'.repeat(64), displayTitle: 'Song', transposeOffset: 0, effectiveKey: 'E',
    chordsVisible: true, setlist: { id: null, index: 0, count: 0 },
    lineIndex: 5, activeLineIds: [5], scrollFraction: 0, autoscroll: { on: false, speed: 10 }, notation: 'chords',
  }, true)
  const landscapeTop = calls.at(-1).top
  assert.equal(landscapeTop, 450 - Math.round(360 * 0.16))

  // When scrollFraction already places active line comfortably inside viewport, no jump occurs
  portrait.scrollTop = 250
  ctrlPortrait.apply({
    songId: 's', contentHash: 'a'.repeat(64), displayTitle: 'Song', transposeOffset: 0, effectiveKey: 'E',
    chordsVisible: true, setlist: { id: null, index: 0, count: 0 },
    lineIndex: 5, activeLineIds: [5], scrollFraction: 0.25, autoscroll: { on: false, speed: 10 }, notation: 'chords',
  }, true)
  assert.equal(Math.round(calls.at(-1).top), Math.round(0.25 * (1600 - 667)))
})

test('immersive safe-area styles, resize re-sync, and active highlight regression across navigation & song transitions', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { dom, teardown } = setupDom()
  const scrollCalls = []
  dom.window.HTMLElement.prototype.scrollTo = function (v) { scrollCalls.push(v); this.scrollTop = v.top }
  const root = createRoot(dom.window.document.getElementById('root'))
  const btn = () => dom.window.document.querySelector('button')
  const viewport = () => dom.window.document.querySelector('[data-testid="band-sync-viewport"]')
  const header = () => dom.window.document.querySelector('[data-testid="band-sync-header"]')
  const highlighted = () => [...dom.window.document.querySelectorAll('[data-live-lyric="true"]')].map(el => Number(el.getAttribute('data-line-index')))

  try {
    await act(async () => root.render(React.createElement(BandSyncRemoteView, { view: makeView() })))
    await act(async () => btn().click())

    // Safe-area insets applied to header & viewport in immersive mode
    assert.match(header().getAttribute('style') || '', /safe-area-inset-top/)
    assert.match(viewport().getAttribute('style') || '', /safe-area-inset-top/)
    assert.match(viewport().getAttribute('style') || '', /safe-area-inset-bottom/)
    assert.ok(btn().className.includes('min-h-11'))
    assert.ok(btn().className.includes('rounded-xl'))

    // Auto-hide header, then verify forward/backward navigation and song transition highlights still update
    await act(async () => { t.mock.timers.tick(BAND_SYNC_HEADER_AUTOHIDE_MS) })
    assert.deepEqual(highlighted(), [1])

    // Forward to line 2
    await act(async () => root.render(React.createElement(BandSyncRemoteView, {
      view: makeView({ sequence: 2, state: { lineIndex: 2, activeLineIds: [2] } }),
    })))
    assert.deepEqual(highlighted(), [2])

    // Backward to line 0
    await act(async () => root.render(React.createElement(BandSyncRemoteView, {
      view: makeView({ sequence: 3, state: { lineIndex: 0, activeLineIds: [0] } }),
    })))
    assert.deepEqual(highlighted(), [0])

    // Resize / orientation change re-applies scroll sync
    const countBeforeResize = scrollCalls.length
    await act(async () => { dom.window.dispatchEvent(new dom.window.Event('orientationchange')) })
    assert.ok(scrollCalls.length > countBeforeResize)

    // Song transition updates highlight cleanly without revealing header while idle
    await act(async () => root.render(React.createElement(BandSyncRemoteView, {
      view: makeView({
        sequence: 4,
        content: {
          contentHash: 'b'.repeat(64),
          snapshot: {
            songId: 'song-2',
            displayTitle: 'Goodness of God',
            lines: [{ type: 'LYRIC', lyrics: 'I love You Lord' }, { type: 'LYRIC', lyrics: 'Oh Your mercy never fails me' }],
            chordsVisible: true,
            transpose: { offset: 0, effectiveKey: 'G' },
            position: { lineIndex: 1 },
            scroll: { top: 0, fraction: 0 },
            mode: { columns: 1, notation: 'chords' },
          },
        },
        state: {
          songId: 'song-2',
          contentHash: 'b'.repeat(64),
          displayTitle: 'Goodness of God',
          effectiveKey: 'G',
          lineIndex: 1,
          activeLineIds: [1],
        },
      }),
    })))
    assert.deepEqual(highlighted(), [1])
    assert.equal(header(), null)
  } finally {
    await act(async () => root.unmount())
    teardown()
  }
})
