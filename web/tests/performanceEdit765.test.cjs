// #734 Performance history: records, merge, void, backup round trip, stats, and "nothing records by itself".
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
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

const ph = require('../src/utils/performanceHistory.ts')
const jb = require('../src/utils/jsonBackup.ts')

const songs = [{ id: 's1', title: 'Amazing Grace', artist: 'Traditional', key: 'G', rawContent: '{title: Amazing Grace}\n{key: G}\n[G]Amazing', format: 'CHORD_PRO' }]
const setlist = { id: 'sl1', name: 'Sunday', songs: [{ id: 's1', entryId: 'e1', position: 0, title: 'Amazing Grace', artist: 'Traditional' }] }
const record = (over = {}) => ph.buildPerformanceRecord({ setlist, draft: ph.buildPerformanceDraft(setlist, songs), skippedEntryIds: new Set(), performedOn: '2027-01-03', id: 'r1', now: new Date('2027-01-03T02:00:00Z'), ...over })
const NOW = new Date('2027-01-05T00:00:00Z')

test('edit date keeps the old value in revisions', () => {
  const store = new MemoryStorage()
  ph.addPerformance(record(), store)
  assert.equal(ph.editPerformanceDate('r1', '2027-01-10', store, NOW), true)
  const [r] = ph.readPerformances(store)
  assert.equal(r.performedOn, '2027-01-10')
  assert.deepEqual(r.revisions, [{ performedOn: '2027-01-03', editedAt: NOW.toISOString() }])
  assert.equal(ph.isValidPerformanceRecord(r), true)
  assert.equal(r.entries.length, 1)
})

test('edit rejects bad dates, voided and unknown records; same date is a no-op', () => {
  const store = new MemoryStorage()
  ph.addPerformance(record(), store)
  assert.equal(ph.editPerformanceDate('r1', '2027-02-30', store, NOW), false)
  assert.equal(ph.editPerformanceDate('nope', '2027-01-04', store, NOW), false)
  assert.equal(ph.editPerformanceDate('r1', '2027-01-03', store, NOW), true)
  assert.equal(ph.readPerformances(store)[0].revisions, undefined)
  ph.voidPerformance('r1', store, NOW)
  assert.equal(ph.editPerformanceDate('r1', '2027-01-04', store, NOW), false)
})

test('merge keeps the later edit and joins revisions; an older copy never undoes an edit', () => {
  const store = new MemoryStorage()
  const original = record()
  ph.addPerformance(original, store)
  ph.editPerformanceDate('r1', '2027-01-10', store, NOW)
  ph.writePerformances([original], store)
  const [r] = ph.readPerformances(store)
  assert.equal(r.performedOn, '2027-01-10')
  assert.equal(r.revisions.length, 1)
  const other = ph.mergePerformances([{ ...original, performedOn: '2027-01-12', editedAt: '2027-01-06T00:00:00.000Z', revisions: [{ performedOn: '2027-01-03', editedAt: '2027-01-06T00:00:00.000Z' }] }], [r])
  assert.equal(other[0].performedOn, '2027-01-12')
  assert.equal(other[0].revisions.length, 2)
})

test('permanent delete works only on voided records and removes the data', () => {
  const store = new MemoryStorage()
  ph.addPerformance(record(), store)
  assert.equal(ph.purgePerformance('r1', store, NOW), false, 'active record cannot be deleted')
  ph.voidPerformance('r1', store, NOW)
  assert.equal(ph.purgePerformance('r1', store, NOW), true)
  assert.deepEqual(ph.readPerformances(store), [])
  assert.deepEqual(ph.readPerformancePurges(store), [{ id: 'r1', purgedAt: NOW.toISOString() }])
  assert.doesNotMatch(store.getItem(ph.PERFORMANCE_HISTORY_KEY), /Amazing Grace/)
})

test('a deleted record does not come back from an older backup or a merge', () => {
  const store = new MemoryStorage()
  const old = record()
  ph.addPerformance(old, store)
  ph.voidPerformance('r1', store, NOW)
  ph.purgePerformance('r1', store, NOW)
  ph.writePerformances([old], store)
  ph.writePerformances([{ ...old, voidedAt: NOW.toISOString() }], store)
  assert.deepEqual(ph.readPerformances(store), [])
})

test('deletion markers travel in backups so another device also drops the record', () => {
  const store = new MemoryStorage()
  const old = record()
  ph.addPerformance(old, store)
  ph.voidPerformance('r1', store, NOW)
  ph.purgePerformance('r1', store, NOW)
  const backup = jb.buildVerifiedBackup(songs, [setlist], '1.0.0', undefined, undefined, ph.readPerformances(store), ph.readPerformancePurges(store))
  const parsed = jb.parseBackupJson(backup.json, { mode: 'replace' })
  assert.equal(parsed.isValid, true, parsed.error)
  assert.deepEqual(parsed.performancePurges, [{ id: 'r1', purgedAt: NOW.toISOString() }])
  assert.deepEqual(parsed.ignoredFields, [])
  const other = new MemoryStorage()
  ph.addPerformance(old, other)
  ph.writePerformances(parsed.performances ?? [], other, parsed.performancePurges)
  assert.deepEqual(ph.readPerformances(other), [])
  // Cloud Backup uses the same builder: a backup made without markers still restores into a device that has them.
  const stale = jb.buildVerifiedBackup(songs, [setlist], '1.0.0', undefined, undefined, [old], [])
  const staleParsed = jb.parseBackupJson(stale.json, { mode: 'replace' })
  ph.writePerformances(staleParsed.performances ?? [], store, staleParsed.performancePurges)
  assert.deepEqual(ph.readPerformances(store), [])
})

test('edited records round trip through a backup; damaged markers are rejected', () => {
  const store = new MemoryStorage()
  ph.addPerformance(record(), store)
  ph.editPerformanceDate('r1', '2027-01-10', store, NOW)
  const recs = ph.readPerformances(store)
  const backup = jb.buildVerifiedBackup(songs, [setlist], '1.0.0', undefined, undefined, recs, [])
  assert.deepEqual(jb.parseBackupJson(backup.json, { mode: 'replace' }).performances, recs)
  const bad = JSON.parse(backup.json)
  bad.performancePurges = [{ id: '' }]
  assert.equal(jb.parseBackupJson(JSON.stringify(bad), { mode: 'replace' }).isValid, false)
})

test('dialog: Confirm opens a review step; only the review button saves; delete needs its own confirmation', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'PerformanceDialog.tsx'), 'utf8')
  assert.match(text, /data-testid="performance-confirm"[\s\S]*?onClick=\{\(\) => setReviewing\(true\)\}/)
  assert.match(text, /data-testid="performance-review-save" onClick=\{confirm\}/)
  assert.match(text, /data-testid="performance-purge" onClick=\{\(\) => setPurgingId/)
  assert.match(text, /data-testid="performance-purge-confirm" onClick=\{\(\) => doPurge/)
  assert.match(text, /data-testid="performance-edit-save"/)
  assert.doesNotMatch(text, /data-testid="performance-confirm"[^>]*onClick=\{confirm\}/)
})

test('dialog: History shows the 5 latest and a plus button expands the rest', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'PerformanceDialog.tsx'), 'utf8')
  assert.match(text, /HISTORY_COLLAPSED_COUNT = 5/)
  assert.match(text, /history\.slice\(0, HISTORY_COLLAPSED_COUNT\)/)
  assert.match(text, /shownHistory\.map\(record/)
  assert.match(text, /data-testid="performance-history-toggle"[\s\S]*?setShowAll\(v => !v\)/)
  assert.match(text, /history\.length > HISTORY_COLLAPSED_COUNT/)
})
