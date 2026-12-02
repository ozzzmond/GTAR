const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')

for (const ext of ['.ts', '.tsx']) {
  require.extensions[ext] = (module, filename) => module._compile(ts.transpileModule(
    fs.readFileSync(filename, 'utf8').replaceAll('import.meta.env', '({DEV:false})'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText, filename)
}

const store = new Map()
if (!global.localStorage) {
  global.localStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)) },
    removeItem: k => { store.delete(k) },
    clear: () => { store.clear() },
    key: i => Array.from(store.keys())[i] ?? null,
    get length() { return store.size },
  }
}

const { resolveDebugLogEnvironmentLabel } = require('../src/utils/env.ts')
const {
  formatExportTimestamp,
  backupExportFileName,
  setlistExportFileName,
  songsZipExportFileName,
  sanitizeSongEntryBaseName,
  buildUniqueSongZipEntryNames,
} = require('../src/utils/exportFilenames.ts')
const { crc32 } = require('../src/utils/zipBuilder.ts')
const { songsToZip } = require('../src/utils/songExport.ts')
const { backupFileName, createBackupPayload, createSingleSetlistPayload, parseBackupJson } = require('../src/utils/jsonBackup.ts')

/** Minimal PKZIP reader that extracts entries and verifies CRC-32 + UTF-8 flags. */
function readZipEntries(bytes) {
  const buf = Buffer.from(bytes)
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const eocdOffset = buf.length - 22
  assert.equal(view.getUint32(eocdOffset, true), 0x06054b50, 'EOCD signature')
  const totalEntries = view.getUint16(eocdOffset + 10, true)
  const centralOffset = view.getUint32(eocdOffset + 16, true)

  const entries = []
  let pos = centralOffset
  for (let i = 0; i < totalEntries; i++) {
    assert.equal(view.getUint32(pos, true), 0x02014b50, 'Central header signature')
    const flags = view.getUint16(pos + 8, true)
    assert.equal(flags & 0x0800, 0x0800, 'UTF-8 filename flag set')
    const method = view.getUint16(pos + 10, true)
    assert.equal(method, 0, 'Store method 0')
    const expectedCrc = view.getUint32(pos + 16, true)
    const size = view.getUint32(pos + 24, true)
    const nameLen = view.getUint16(pos + 28, true)
    const extraLen = view.getUint16(pos + 30, true)
    const commentLen = view.getUint16(pos + 32, true)
    const localOffset = view.getUint32(pos + 42, true)
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8')

    assert.equal(view.getUint32(localOffset, true), 0x04034b50, 'Local header signature')
    const localNameLen = view.getUint16(localOffset + 26, true)
    const localExtraLen = view.getUint16(localOffset + 28, true)
    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    const data = buf.subarray(dataStart, dataStart + size)
    assert.equal(crc32(data), expectedCrc, `CRC-32 matches for ${name}`)
    entries.push({ name, text: data.toString('utf8') })

    pos += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

test('Scope 1: resolveDebugLogEnvironmentLabel maps all four identities', () => {
  assert.equal(resolveDebugLogEnvironmentLabel({ isDev: true, isGtar1Demo: false, isGtar1Release: false }), 'Dev')
  assert.equal(resolveDebugLogEnvironmentLabel({ isDev: false, isGtar1Demo: false, isGtar1Release: false }), 'Prod')
  assert.equal(resolveDebugLogEnvironmentLabel({ isDev: false, isGtar1Demo: false, isGtar1Release: true }), 'Stable Release')
  assert.equal(resolveDebugLogEnvironmentLabel({ isDev: false, isGtar1Demo: true, isGtar1Release: true }), 'Demo')
})

test('Scope 2: backup and songs ZIP filenames use MM-DD-YYYY-HHMM with zero-padding and midnight', () => {
  const morning = new Date(2026, 0, 5, 9, 5, 0) // Jan 5, 2026 09:05
  assert.equal(formatExportTimestamp(morning), '01-05-2026-0905')
  assert.equal(backupExportFileName(morning), '01-05-2026-0905-backup.json')
  assert.equal(songsZipExportFileName(morning), '01-05-2026-0905-songs.zip')
  assert.equal(backupFileName(morning), '01-05-2026-0905-backup.json')

  const midnight = new Date(2026, 11, 2, 0, 0, 0) // Dec 2, 2026 00:00
  assert.equal(formatExportTimestamp(midnight), '12-02-2026-0000')
  assert.equal(backupExportFileName(midnight), '12-02-2026-0000-backup.json')
  assert.equal(songsZipExportFileName(midnight), '12-02-2026-0000-songs.zip')

  const late = new Date(2026, 11, 31, 23, 59, 0) // Dec 31, 2026 23:59
  assert.equal(formatExportTimestamp(late), '12-31-2026-2359')
})

test('Scope 2 (follow-up): setlistExportFileName uses sanitized setlist name without timestamp', () => {
  assert.equal(setlistExportFileName('12-06-2026'), '12-06-2026-setlist.json')
  assert.equal(setlistExportFileName('Sunday Worship'), 'Sunday Worship-setlist.json')
  assert.equal(setlistExportFileName('Christmas Service'), 'Christmas Service-setlist.json')
  assert.equal(setlistExportFileName('Café Worship — 讚美之泉'), 'Café Worship — 讚美之泉-setlist.json')
  assert.equal(setlistExportFileName('../../etc/passwd'), 'etc passwd-setlist.json')
  assert.equal(setlistExportFileName('A/B\\C:D*E?F"G<H>I|J'), 'A B C D E F G H I J-setlist.json')
  assert.equal(setlistExportFileName(''), 'export-setlist.json')
  assert.equal(setlistExportFileName('...'), 'export-setlist.json')
  assert.equal(setlistExportFileName('   ///   '), 'export-setlist.json')
})

test('Scope 2: backup and single-setlist JSON payloads remain import-compatible', () => {
  const song = {
    id: 's1',
    title: 'Amazing Grace',
    artist: 'John Newton',
    key: 'G',
    rawContent: '{title: Amazing Grace}\n{key: G}\n[G]Amazing [C]grace\n',
    format: 'CHORD_PRO',
    transposeOffset: 0,
  }
  const setlist = { id: 'sl1', name: 'Sunday', songs: [{ entryId: 'e1', position: 0, id: 's1', title: 'Amazing Grace' }] }
  const backupJson = JSON.stringify(createBackupPayload([song], [setlist], '1.1.12'))
  const parsedBackup = parseBackupJson(backupJson)
  assert.equal(parsedBackup.isValid, true)
  assert.equal(parsedBackup.songs.length, 1)

  const setlistJson = JSON.stringify(createSingleSetlistPayload(setlist, [song]))
  const parsedSetlist = parseBackupJson(setlistJson)
  assert.equal(parsedSetlist.isValid, true)
  assert.equal(parsedSetlist.isSingleSetlist, true)
  assert.equal(parsedSetlist.songs[0].title, 'Amazing Grace')
})

test('Scope 3: sanitizeSongEntryBaseName & buildUniqueSongZipEntryNames block traversal and resolve collisions', () => {
  assert.equal(sanitizeSongEntryBaseName('../../etc/passwd'), 'etc passwd')
  assert.equal(sanitizeSongEntryBaseName('..'), 'song')
  assert.equal(sanitizeSongEntryBaseName('...'), 'song')
  assert.equal(sanitizeSongEntryBaseName('A/B\\C:D*E?F"G<H>I|J'), 'A B C D E F G H I J')
  assert.equal(sanitizeSongEntryBaseName('Café Worship — 讚美之泉'), 'Café Worship — 讚美之泉')

  const names = buildUniqueSongZipEntryNames([
    'Amazing Grace',
    'amazing grace',
    'AMAZING GRACE',
    '../../etc/passwd',
    'etc/passwd',
    'Café Worship',
  ])
  assert.deepEqual(names, [
    'Amazing Grace.txt',
    'amazing grace (2).txt',
    'AMAZING GRACE (3).txt',
    'etc passwd.txt',
    'etc passwd (2).txt',
    'Café Worship.txt',
  ])
  for (const name of names) {
    assert.ok(!name.includes('/') && !name.includes('\\') && !name.includes('..'), `Safe entry name: ${name}`)
  }
})

test('Scope 3: songsToZip exports single & multi-song ZIP preserving UTF-8 ChordPro without transpose or {new_song}', () => {
  const fixedDate = new Date(2026, 11, 2, 20, 47, 0)
  const s1 = {
    id: '1',
    title: 'Café Canción',
    artist: 'Coro',
    key: 'D',
    transposeOffset: 4, // Must NOT be applied to ChordPro ZIP export
    rawContent: '{title: Café Canción}\n{key: D}\n[D]Hola [G]mundo 🎵\n',
    format: 'CHORD_PRO',
  }
  const s2 = {
    id: '2',
    title: 'café canción', // Case-insensitive collision with s1
    artist: 'Band',
    key: 'E',
    rawContent: '{title: café canción}\n{key: E}\n[E]Second [A]chart\n',
    format: 'CHORD_PRO',
  }

  const singleZip = songsToZip([s1], fixedDate)
  assert.equal(singleZip.filename, '12-02-2026-2047-songs.zip')
  const singleEntries = readZipEntries(singleZip.bytes)
  assert.deepEqual(singleEntries, [{ name: 'Café Canción.txt', text: s1.rawContent }])

  const multiZip = songsToZip([s1, s2], fixedDate)
  assert.equal(multiZip.filename, '12-02-2026-2047-songs.zip')
  const multiEntries = readZipEntries(multiZip.bytes)
  assert.equal(multiEntries.length, 2)
  assert.equal(multiEntries[0].name, 'Café Canción.txt')
  assert.equal(multiEntries[0].text, s1.rawContent)
  assert.equal(multiEntries[1].name, 'café canción (2).txt')
  assert.equal(multiEntries[1].text, s2.rawContent)
  assert.ok(!multiEntries[0].text.includes('{new_song}'))
  assert.ok(multiEntries[0].text.includes('{key: D}') && multiEntries[0].text.includes('[D]Hola'))
})
