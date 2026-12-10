// #735 Setlist description and per-entry notes: independence, backup/restore, merge visibility, shares, Stage chip.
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

class MemoryStorage {
  constructor() { this.map = new Map() }
  get length() { return this.map.size }
  key(i) { return [...this.map.keys()][i] ?? null }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null }
  setItem(k, v) { this.map.set(k, String(v)) }
  removeItem(k) { this.map.delete(k) }
  clear() { this.map.clear() }
}
global.localStorage = new MemoryStorage()

const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const notes = require('../src/utils/setlistNotes.ts')
const jb = require('../src/utils/jsonBackup.ts')
const importIdentity = require('../src/utils/importIdentity.ts')
const shared = require('../src/utils/sharedSetlist.ts')
const { StageSetlistNote } = require('../src/components/StageSetlistNote.tsx')

const songs = [
  { id: 's1', title: 'Amazing Grace', artist: 'Traditional', key: 'G', rawContent: '{title: Amazing Grace}\n{key: G}\n[G]Amazing grace', format: 'CHORD_PRO' },
  { id: 's2', title: 'Still', artist: 'Hillsong', key: 'D', rawContent: '{title: Still}\n{key: D}\n[D]Be still', format: 'CHORD_PRO' },
]
const ref = (id, entryId, title, artist, position) => ({ id, entryId, position, title, artist })
const sundayBase = () => ({ id: 'sl1', name: 'Sunday', createdAt: 1, songs: [ref('s1', 'e1', 'Amazing Grace', 'Traditional', 0), ref('s2', 'e2', 'Still', 'Hillsong', 1)] })
const midweek = () => ({ id: 'sl2', name: 'Midweek', createdAt: 2, songs: [ref('s1', 'e9', 'Amazing Grace', 'Traditional', 0)] })

test('same song in two setlists keeps independent notes; songs are untouched', () => {
  const a = notes.setSetlistEntryNote(sundayBase(), 'e1', 'First song, key of G')
  const b = notes.setSetlistEntryNote(midweek(), 'e9', 'Acoustic intro only')
  assert.equal(a.songs[0].note, 'First song, key of G')
  assert.equal(b.songs[0].note, 'Acoustic intro only')
  assert.equal(a.songs[1].note, undefined)
  assert.equal(songs[0].rawContent, '{title: Amazing Grace}\n{key: G}\n[G]Amazing grace')
})

test('empty text removes the field; text is trimmed and capped', () => {
  const withNote = notes.setSetlistEntryNote(sundayBase(), 'e1', '  hello  ')
  assert.equal(withNote.songs[0].note, 'hello')
  const cleared = notes.setSetlistEntryNote(withNote, 'e1', '   ')
  assert.equal('note' in cleared.songs[0], false)
  assert.equal(notes.setSetlistEntryNote(sundayBase(), 'e1', 'x'.repeat(999)).songs[0].note.length, notes.MAX_SETLIST_NOTE)
  const desc = notes.setSetlistDescription(sundayBase(), 'y'.repeat(999))
  assert.equal(desc.description.length, notes.MAX_SETLIST_DESCRIPTION)
  assert.equal('description' in notes.setSetlistDescription(desc, ''), false)
  assert.equal(notes.setSetlistEntryNote(sundayBase(), 'missing', 'x').songs.some(r => r.note), false)
})

test('setlists without notes export exactly as before (no new keys)', () => {
  const json = jb.buildVerifiedBackup(songs, [sundayBase()], '1.0.0', undefined, undefined, []).json
  assert.doesNotMatch(json, /"note"|"description"/)
})

test('backup round trip keeps description and notes, with no ignored-field report', () => {
  let sunday = notes.setSetlistDescription(sundayBase(), 'Acoustic worship setup')
  sunday = notes.setSetlistEntryNote(sunday, 'e1', 'First song, key of G')
  sunday = notes.setSetlistEntryNote(sunday, 'e2', 'Start immediately after prayer')
  const backup = jb.buildVerifiedBackup(songs, [sunday, midweek()], '1.0.0', undefined, undefined, [])
  for (const mode of ['replace', 'merge']) {
    const parsed = jb.parseBackupJson(backup.json, { mode, existingSongs: [] })
    assert.equal(parsed.isValid, true, parsed.error)
    assert.deepEqual(parsed.ignoredFields, [])
    const restored = parsed.setlists.find(l => l.id === 'sl1')
    assert.equal(restored.description, 'Acoustic worship setup')
    assert.deepEqual(restored.songs.map(r => r.note), ['First song, key of G', 'Start immediately after prayer'])
  }
})

test('overlong or non-text notes are rejected when a backup is read', () => {
  const backup = JSON.parse(jb.buildVerifiedBackup(songs, [sundayBase()], '1.0.0', undefined, undefined, []).json)
  backup.setlists[0].songs[0].note = 'x'.repeat(notes.MAX_SETLIST_NOTE + 1)
  const parsed = jb.parseBackupJson(JSON.stringify(backup), { mode: 'replace' })
  assert.equal(parsed.isValid, false)
  assert.match(parsed.error, /note/)
  const backup2 = JSON.parse(jb.buildVerifiedBackup(songs, [sundayBase()], '1.0.0', undefined, undefined, []).json)
  backup2.setlists[0].description = 42
  assert.equal(jb.parseBackupJson(JSON.stringify(backup2), { mode: 'replace' }).isValid, false)
})

test('a notes-only difference on merge is reported as skipped, not lost silently', () => {
  const device = sundayBase()
  const incoming = notes.setSetlistEntryNote(sundayBase(), 'e1', 'New note from backup')
  const report = importIdentity.mergeImportedSetlistsWithReport([device], [incoming])
  assert.deepEqual(report.skipped.map(s => s.id), ['sl1'])
  assert.equal(report.setlists[0].songs[0].note, undefined, 'device copy is kept')
  const same = importIdentity.mergeImportedSetlistsWithReport([incoming], [notes.setSetlistEntryNote(sundayBase(), 'e1', 'New note from backup')])
  assert.deepEqual(same.skipped, [])
  const descDiff = importIdentity.mergeImportedSetlistsWithReport([device], [notes.setSetlistDescription(sundayBase(), 'x')])
  assert.equal(descDiff.skipped.length, 1)
})

test('QR and Cloud share payloads carry no notes', () => {
  let sunday = notes.setSetlistDescription(sundayBase(), 'Private description')
  sunday = notes.setSetlistEntryNote(sunday, 'e1', 'Private note')
  const payload = shared.sanitizeSetlistForShare(sunday, songs)
  assert.doesNotMatch(JSON.stringify(payload), /Private/)
})

test('Stage chip: hidden with nothing to show, shows the note, description shown too when given', () => {
  assert.equal(renderToStaticMarkup(React.createElement(StageSetlistNote, { bottom: '0px' })), '')
  const html = renderToStaticMarkup(React.createElement(StageSetlistNote, { note: 'Acoustic intro only', bottom: '0px' }))
  assert.match(html, /Acoustic intro only/)
  assert.match(html, /aria-expanded="false"/)
  const descOnly = renderToStaticMarkup(React.createElement(StageSetlistNote, { description: 'Acoustic worship setup', bottom: '0px' }))
  assert.match(descOnly, /Acoustic worship setup/)
})
