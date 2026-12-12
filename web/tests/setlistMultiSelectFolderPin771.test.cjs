// #771: New Folder pinned under the Setlists & Folders header; Ctrl/Shift multi-select of setlists.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const h = require('./helpers/tabHarness.cjs')

const mount = async (element) => {
  const React = require('react'), { act } = React
  const { createRoot } = require('react-dom/client')
  global.IS_REACT_ACT_ENVIRONMENT = true
  const host = document.createElement('div'); document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => root.render(element))
  return { host, act, rerender: el => act(async () => root.render(el)), done: async () => { await act(async () => root.unmount()); host.remove() } }
}
const lists = Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, name: `Set ${i}`, songs: [], folderId: null }))

test('New Folder button and its editor render directly under the section header', async () => {
  const React = require('react')
  const { MusicExplorerNav } = require('../src/components/MusicExplorerNav.tsx')
  const songs = h.library(1, 0).songs
  const m = await mount(React.createElement(MusicExplorerNav, { songs, setlists: lists, folders: [], currentSelection: { type: 'ALL_SETLISTS' }, onSelect() {}, onSaveFolder: () => true }))
  try {
    const creator = m.host.querySelector('[data-testid="explorer-folder-creator"]')
    const button = [...creator.querySelectorAll('button')].find(b => b.textContent === 'New Folder')
    assert.ok(button, 'New Folder is inside the pinned creator slot')
    const all = m.host.querySelector('[data-testid="explorer-nav-all-setlists"]')
    assert.ok(creator.compareDocumentPosition(all) & 4, 'creator slot precedes All Setlists')
    await m.act(async () => button.click())
    assert.ok(creator.querySelector('form[aria-label="Folder editor"]'), 'editor opens under the button')
    assert.equal(m.host.querySelectorAll('form[aria-label="Folder editor"]').length, 1)
  } finally { await m.done() }
})

test('Ctrl toggles, Shift selects a range, plain click clears, Move to folder applies to all selected', async () => {
  const React = require('react')
  const { SetlistWorkspace } = require('../src/components/SetlistWorkspace.tsx')
  const moved = []
  const props = { scope: 'ALL_SETLISTS', setlists: lists, songs: [], folders: [{ id: 'f1', name: 'F1', parentId: null }], onSetlistFolderChange: (id, f) => { moved.push([id, f]); return true } }
  const m = await mount(React.createElement(SetlistWorkspace, props))
  try {
    const card = id => m.host.querySelector(`[data-testid="workspace-setlist-card-${id}"]`)
    const click = (id, init) => m.act(async () => card(id).dispatchEvent(new window.MouseEvent('click', { bubbles: true, ...init })))
    const count = () => m.host.querySelector('[data-testid="setlist-selection-count"]')?.textContent
    await click('s1', { ctrlKey: true })
    assert.equal(count(), '1 selected')
    await click('s3', { ctrlKey: true })
    assert.equal(count(), '2 selected')
    await click('s3', { ctrlKey: true })
    assert.equal(count(), '1 selected')
    await click('s1', { ctrlKey: true })
    await click('s4', { shiftKey: true })
    assert.equal(count(), '4 selected')
    const select = m.host.querySelector('[data-testid="setlist-selection-move"]')
    await m.act(async () => { select.value = 'f1'; select.dispatchEvent(new window.Event('change', { bubbles: true })) })
    assert.deepEqual(moved.map(x => x[0]).sort(), ['s1', 's2', 's3', 's4'])
    assert.ok(moved.every(x => x[1] === 'f1'))
    assert.equal(count(), undefined)
    await click('s0', { ctrlKey: true })
    await m.act(async () => m.host.querySelector('[data-testid="setlist-selection-clear"]').click())
    assert.equal(count(), undefined)
  } finally { await m.done() }
})

test('double-click opens the rename editor for folders and tags', async () => {
  const React = require('react')
  const { MusicExplorerNav } = require('../src/components/MusicExplorerNav.tsx')
  const songs = h.library(1, 0).songs.map(s => ({ ...s, tags: ['rock'] }))
  const m = await mount(React.createElement(MusicExplorerNav, { songs, setlists: lists, folders: [{ id: 'f1', name: 'F1', parentId: null }], currentSelection: { type: 'ALL_SETLISTS' }, onSelect() {}, onSaveFolder: () => true, onChangeTag: () => true }))
  try {
    const dbl = el => m.act(async () => el.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true })))
    await dbl(m.host.querySelector('[data-explorer-drop-folder="f1"]'))
    assert.equal(m.host.querySelector('form[aria-label="Folder editor"] input[aria-label="Folder name"]').value, 'F1')
    await dbl(m.host.querySelector('[data-testid="explorer-nav-tag-rock"]'))
    assert.ok(m.host.querySelector('form[aria-label="Edit tag rock"] input[aria-label="Tag name"]'))
  } finally { await m.done() }
})

test('editing an existing folder opens its editor directly under that folder row', async () => {
  const React = require('react')
  const { MusicExplorerNav } = require('../src/components/MusicExplorerNav.tsx')
  const songs = h.library(1, 0).songs
  const folders = [{ id: 'f1', name: 'F1', parentId: null }, { id: 'f2', name: 'F2', parentId: null }, { id: 'f3', name: 'F3', parentId: null }]
  const m = await mount(React.createElement(MusicExplorerNav, { songs, setlists: lists, folders, currentSelection: { type: 'ALL_SETLISTS' }, onSelect() {}, onSaveFolder: () => true }))
  try {
    await m.act(async () => m.host.querySelector('[aria-label="Folder actions for F2"]').click())
    const form = m.host.querySelector('form[aria-label="Folder editor"]')
    const f2 = m.host.querySelector('[data-explorer-drop-folder="f2"]')
    const f3 = m.host.querySelector('[data-explorer-drop-folder="f3"]')
    assert.ok(f2.compareDocumentPosition(form) & 4, 'editor follows the F2 row')
    assert.ok(form.compareDocumentPosition(f3) & 4, 'editor precedes the F3 row')
  } finally { await m.done() }
})
