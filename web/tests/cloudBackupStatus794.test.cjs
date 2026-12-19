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
Object.assign(global, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, Event: dom.window.Event })
const { persistLibrary } = require('../src/utils/syncJournal.ts')
const { buildVerifiedBackup } = require('../src/utils/jsonBackup.ts')
const { checkCloudBackupStatus, readLocalSnapshot, readLocalToken } = require('../src/utils/cloudBackupStatus.ts')
const { PERFORMANCE_HISTORY_KEY } = require('../src/utils/performanceHistory.ts')

const song = (over = {}) => ({ id: 'song-1', title: 'Song', artist: 'A', rawContent: '[G]Hello', isDeleted: false, ...over })
const save = (songs = [song()], setlists = []) => persistLibrary({ songs, setlists })

/** A cloud holding the given backup JSON strings, newest first. */
function cloud(jsons, extra = {}) {
  const entries = jsons.map((_, i) => ({ id: `b${jsons.length - i}`, createdAt: `2026-12-15T0${i}:00:00.000Z`, size: 1 }))
  return {
    listBackups: async () => entries,
    readBackup: async id => jsons[entries.findIndex(e => e.id === id)] ?? null,
    readLocal: readLocalSnapshot,
    flush: async () => {},
    ...extra,
  }
}
const backupOfLocal = () => {
  const local = readLocalSnapshot()
  return buildVerifiedBackup(JSON.parse(local.json).songs, JSON.parse(local.json).setlists).json
}
const stateOf = async deps => (await checkCloudBackupStatus(deps)).state

test('#794 identical content matches despite different export time', async () => {
  localStorage.clear(); save()
  const first = backupOfLocal()
  await new Promise(r => setTimeout(r, 5))
  const result = await checkCloudBackupStatus(cloud([first]))
  assert.equal(result.state, 'MATCHED')
  assert.equal(result.latestId, 'b1')
})

test('#794 edited chords with the same counts and ids is DIFFERENT', async () => {
  localStorage.clear(); save()
  const backup = backupOfLocal()
  save([song({ rawContent: '[A]Hello' })])
  assert.equal(await stateOf(cloud([backup])), 'DIFFERENT')
})

test('#794 changed backed-up setting is DIFFERENT', async () => {
  localStorage.clear(); save()
  const backup = backupOfLocal()
  localStorage.setItem('gtar_tv_font_size', '40')
  assert.equal(await stateOf(cloud([backup])), 'DIFFERENT')
})

test('#794 unreadable history is UNVERIFIED', async () => {
  localStorage.clear(); save()
  const backup = backupOfLocal()
  localStorage.setItem(PERFORMANCE_HISTORY_KEY, '{not json')
  assert.equal(await stateOf(cloud([backup])), 'UNVERIFIED')
  localStorage.removeItem(PERFORMANCE_HISTORY_KEY)
  assert.equal(await stateOf(cloud([backup])), 'MATCHED')
})

test('#794 opening a song alone does not cause DIFFERENT', async () => {
  localStorage.clear(); save([song({ lastOpenedAt: 1000 })])
  const backup = backupOfLocal()
  save([song({ lastOpenedAt: 99999 })])
  assert.equal(await stateOf(cloud([backup])), 'MATCHED')
})

test('#794 song order is meaningful', async () => {
  localStorage.clear(); save([song(), song({ id: 'song-2', title: 'Two' })])
  const backup = backupOfLocal()
  save([song({ id: 'song-2', title: 'Two' }), song()])
  assert.equal(await stateOf(cloud([backup])), 'DIFFERENT')
})

test('#794 empty history is NO_BACKUP; cloud list failure is UNVERIFIED, never NO_BACKUP', async () => {
  localStorage.clear(); save()
  assert.equal(await stateOf(cloud([])), 'NO_BACKUP')
  assert.equal(await stateOf(cloud([], { listBackups: async () => { throw new Error('NETWORK') } })), 'UNVERIFIED')
})

test('#794 unreadable, invalid and missing cloud backups are UNVERIFIED', async () => {
  localStorage.clear(); save()
  assert.equal(await stateOf(cloud([backupOfLocal()], { readBackup: async () => { throw new Error('INTEGRITY_CHECK_FAILED') } })), 'UNVERIFIED')
  assert.equal(await stateOf(cloud(['{"hello":1}'])), 'UNVERIFIED')
  assert.equal(await stateOf(cloud([backupOfLocal()], { readBackup: async () => null })), 'UNVERIFIED')
})

test('#794 a concurrent cloud upload, a pending save, a stale tab and a local change cannot give MATCHED', async () => {
  localStorage.clear(); save()
  const backup = backupOfLocal()
  let calls = 0
  const moving = cloud([backup], { listBackups: async () => (++calls > 1 ? [{ id: 'b2', createdAt: 'x', size: 1 }, { id: 'b1', createdAt: 'y', size: 1 }] : [{ id: 'b1', createdAt: 'y', size: 1 }]) })
  const raced = await checkCloudBackupStatus(moving)
  assert.equal(raced.state, 'UNVERIFIED'); assert.equal(raced.reason, 'CLOUD_CHANGED')

  const pending = await checkCloudBackupStatus(cloud([backup], { flush: async () => { throw new Error('write failed') } }))
  assert.equal(pending.reason, 'PENDING_SAVE')

  const stale = await checkCloudBackupStatus(cloud([backup], { readLocal: () => ({ ...readLocalSnapshot(), loadedRevision: 'older' }) }))
  assert.equal(stale.reason, 'STALE_TAB')

  const changing = await checkCloudBackupStatus(cloud([backup], { readBackup: async id => { save([song({ title: 'Edited meanwhile' })]); return backup } }))
  assert.equal(changing.state, 'UNVERIFIED'); assert.equal(changing.reason, 'LOCAL_CHANGED')
})

test('#794 a legacy cloud backup without ids cannot be compared and is UNVERIFIED', async () => {
  localStorage.clear(); save()
  const legacy = JSON.parse(backupOfLocal())
  for (const s of legacy.songs) delete s.id
  delete legacy.contentFingerprint
  assert.equal(await stateOf(cloud([JSON.stringify(legacy)])), 'UNVERIFIED')
})

test('#794 local token changes with library, history and settings, and the check never writes or uploads', async () => {
  localStorage.clear(); save()
  const t1 = readLocalToken()
  save([song({ title: 'Other' })])
  assert.notEqual(readLocalToken(), t1)
  const before = JSON.stringify(Object.entries(localStorage))
  await checkCloudBackupStatus(cloud([backupOfLocal()]))
  assert.equal(JSON.stringify(Object.entries(localStorage)), before)
})

test('#801 malformed performance records or purge markers are UNVERIFIED, never MATCHED', async () => {
  localStorage.clear(); save()
  const backup = backupOfLocal()
  const cases = [
    { version: 1, records: [{ id: 'bad' }], purged: [] },
    { version: 1, records: [], purged: [{ id: '' }] },
    { version: 1, records: 'nope', purged: [] },
    { version: 1, records: [], purged: 'nope' },
    [],
    null,
  ]
  for (const value of cases) {
    localStorage.setItem(PERFORMANCE_HISTORY_KEY, JSON.stringify(value))
    const result = await checkCloudBackupStatus(cloud([backup]))
    assert.equal(result.state, 'UNVERIFIED', JSON.stringify(value))
  }
  localStorage.setItem(PERFORMANCE_HISTORY_KEY, JSON.stringify({ version: 1, records: [], purged: [] }))
  assert.equal(await stateOf(cloud([backupOfLocal()])), 'MATCHED')
})

test('#825 DIFFERENT says which kinds of data differ', async () => {
  localStorage.clear(); save()
  const backup = backupOfLocal()
  save([song({ rawContent: '[A]Hello' })])
  const result = await checkCloudBackupStatus(cloud([backup]))
  assert.equal(result.state, 'DIFFERENT')
  assert.deepEqual(result.differs, ['songs'])
})

test('#825 naming a backup is a label only and never changes the result', async () => {
  localStorage.clear(); save()
  const { saveBackupName, readBackupNames, pruneBackupNames } = require('../src/utils/cloudBackupSettings.ts')
  const deps = cloud([backupOfLocal()])
  assert.equal(await stateOf(deps), 'MATCHED')
  saveBackupName('b1', '  Before   Sunday service ')
  assert.deepEqual(readBackupNames(), { b1: 'Before Sunday service' })
  assert.equal(await stateOf(deps), 'MATCHED')
  saveBackupName('b1', '')
  assert.deepEqual(readBackupNames(), {})
  saveBackupName('b1', 'keep'); saveBackupName('gone', 'old')
  assert.deepEqual(pruneBackupNames(['b1']), { b1: 'keep' })
})

test('#825 history added after a backup is explained, and the same history matches', async () => {
  localStorage.clear(); save()
  const { writePerformances } = require('../src/utils/performanceHistory.ts')
  const rec = id => ({ id, schema: 1, performedOn: '2026-12-01', recordedAt: '2026-12-01T01:00:00.000Z', setlistId: 's1', setlistName: 'S', entries: [] })
  writePerformances([rec('p1')])
  const backup = backupOfLocal()
  assert.equal(await stateOf(cloud([backup])), 'MATCHED')
  writePerformances([rec('p2')])
  const result = await checkCloudBackupStatus(cloud([backup]))
  assert.equal(result.state, 'DIFFERENT')
  assert.deepEqual(result.differs, ['history'])
  assert.equal(result.localHasExtraHistory, true)
})
