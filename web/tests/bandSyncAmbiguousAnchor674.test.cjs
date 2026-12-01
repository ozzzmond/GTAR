// #674 / #663 review: repeated identical lyrics in several sections publish every occurrence in activeLineIds.
// The follower must not snap to the earliest occurrence when the leader is already on a later one.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(
  fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename)
const { createBandSyncScroll } = require('../src/utils/bandSyncScroll.ts')

const DOC_TOP = { 2: 100, 20: 1800 }
function makeViewport() {
  const calls = []
  return {
    calls, scrollTop: 0, scrollHeight: 2400, clientHeight: 667,
    querySelector(selector) {
      const id = Number(/data-line-index="(\d+)"/.exec(selector)?.[1])
      if (!(id in DOC_TOP)) return null
      return { getBoundingClientRect: () => ({ top: DOC_TOP[id] - this.scrollTop, bottom: DOC_TOP[id] + 32 - this.scrollTop }) }
    },
    getBoundingClientRect: () => ({ top: 0 }),
    scrollTo(value) { calls.push(value); this.scrollTop = value.top },
  }
}
const state = over => ({
  songId: 's', contentHash: 'a'.repeat(64), displayTitle: 'Song', transposeOffset: 0, effectiveKey: 'E',
  chordsVisible: true, setlist: { id: null, index: 0, count: 0 }, notation: 'chords',
  autoscroll: { on: false, speed: 10 }, lineIndex: 2, activeLineIds: [2, 20], ...over,
})
const max = 2400 - 667

for (const [name, options] of [['no top offset', undefined], ['with top offset', { getTopOffset: () => 107 }]]) {
  test(`#674 ambiguous anchor (${name}): leader on later occurrence, follower does not jump back to the earliest`, () => {
    const viewport = makeViewport()
    const ctrl = createBandSyncScroll(viewport, { frame: () => 1, cancel: () => {} }, options)
    const fraction = 1500 / max
    ctrl.apply(state({ scrollFraction: fraction }), true)
    assert.equal(Math.round(viewport.calls.at(-1).top), 1500)
  })

  test(`#674 ambiguous anchor (${name}): leader on the earliest occurrence stays there`, () => {
    const viewport = makeViewport()
    const ctrl = createBandSyncScroll(viewport, { frame: () => 1, cancel: () => {} }, options)
    ctrl.apply(state({ scrollFraction: 0 }), true)
    const top = viewport.calls.at(-1).top
    assert.ok(top <= 100, `expected top at or above line 2, got ${top}`)
  })
}
