const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')

require.extensions['.ts'] = (module, filename) =>
  module._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8').replaceAll('import.meta.env', '({DEV:false})'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText,
    filename
  )

const { moveListItem, indexAfterMove, dropIndexFromMidpoints } = require('../src/utils/setlistSongs.ts')

test('moveListItem moves first, middle and last rows without mutating input', () => {
  const list = ['a', 'b', 'c', 'd', 'e']
  assert.deepEqual(moveListItem(list, 0, 4), ['b', 'c', 'd', 'e', 'a'])
  assert.deepEqual(moveListItem(list, 4, 0), ['e', 'a', 'b', 'c', 'd'])
  assert.deepEqual(moveListItem(list, 1, 3), ['a', 'c', 'd', 'b', 'e'])
  assert.deepEqual(list, ['a', 'b', 'c', 'd', 'e'])
})

test('moveListItem rejects no-op and out-of-range moves', () => {
  const list = ['a', 'b', 'c']
  assert.equal(moveListItem(list, 1, 1), null)
  assert.equal(moveListItem(list, -1, 1), null)
  assert.equal(moveListItem(list, 0, 3), null)
})

test('indexAfterMove keeps a tracked song position correct', () => {
  const list = ['a', 'b', 'c', 'd', 'e']
  for (let from = 0; from < 5; from++) {
    for (let to = 0; to < 5; to++) {
      if (from === to) continue
      const moved = moveListItem(list, from, to)
      for (let tracked = 0; tracked < 5; tracked++) {
        assert.equal(moved[indexAfterMove(tracked, from, to)], list[tracked], `from ${from} to ${to} tracked ${tracked}`)
      }
    }
  }
})

test('dropIndexFromMidpoints follows the pointer over the other rows', () => {
  const mids = [10, 30, 50, 70, 90]
  assert.equal(dropIndexFromMidpoints(mids, 2, 0), 0)
  assert.equal(dropIndexFromMidpoints(mids, 2, 45), 2)
  assert.equal(dropIndexFromMidpoints(mids, 2, 200), 4)
  assert.equal(dropIndexFromMidpoints(mids, 0, 35), 1)
  assert.equal(dropIndexFromMidpoints(mids, 4, 5), 0)
})

test('workspace wires hold-drag to the reorder handler and keeps arrows', () => {
  const src = fs.readFileSync(require.resolve('../src/components/SetlistWorkspace.tsx'), 'utf8')
  assert.match(src, /useHoldDragReorder/)
  assert.match(src, /onMoveSongTo/)
  assert.match(src, /workspace-entry-\$\{idx\}-up/)
  assert.match(src, /workspace-entry-\$\{idx\}-down/)
})
