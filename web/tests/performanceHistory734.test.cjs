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

const songs = [
  { id: 's1', title: 'Amazing Grace', artist: 'Traditional', key: 'G', rawContent: '{title: Amazing Grace}\n{key: G}\n[G]Amazing', format: 'CHORD_PRO', transposeOffset: 2 },
  { id: 's2', title: 'Still', artist: 'Hillsong', key: 'D', rawContent: '{title: Still}\n{key: D}\n[D]Still', format: 'CHORD_PRO' },
]
const setlist = { id: 'sl1', name: 'Sunday', songs: [
  { id: 's1', entryId: 'e1', position: 0, title: 'Amazing Grace', artist: 'Traditional' },
  { id: 's2', entryId: 'e2', position: 1, title: 'Still', artist: 'Hillsong' },
  { id: 'gone', entryId: 'e3', position: 2, title: 'Missing Song' },
] }
const record = (over = {}) => ph.buildPerformanceRecord({ setlist, draft: ph.buildPerformanceDraft(setlist, songs), skippedEntryIds: new Set(), performedOn: '2027-01-03', id: 'r1', now: new Date('2027-01-03T02:00:00Z'), ...over })

test('draft uses PERFORMANCE_KEY (chart key plus transpose) and marks unresolved songs', () => {
  const draft = ph.buildPerformanceDraft(setlist, songs)
  assert.equal(draft[0].performanceKey, 'A')
  assert.equal(draft[1].performanceKey, 'D')
  assert.equal(draft[2].resolved, false)
})

test('record keeps snapshots; unresolved and skipped entries are not played', () => {
  const r = record({ skippedEntryIds: new Set(['e2']) })
  assert.deepEqual(r.entries.map(e => e.status), ['played', 'skipped', 'skipped'])
  assert.equal(r.setlistName, 'Sunday')
  assert.equal(ph.isValidPerformanceRecord(r), true)
})

test('adding the same record twice stores one record (double tap / retry)', () => {
  const store = new MemoryStorage()
  assert.equal(ph.addPerformance(record(), store), true)
  assert.equal(ph.addPerformance(record(), store), true)
  assert.equal(ph.readPerformances(store).length, 1)
})

test('same setlist on the same date is found for the warning, and a second record is still allowed', () => {
  const store = new MemoryStorage()
  ph.addPerformance(record(), store)
  assert.ok(ph.findSameDayPerformance(ph.readPerformances(store), 'sl1', '2027-01-03'))
  assert.equal(ph.findSameDayPerformance(ph.readPerformances(store), 'sl1', '2027-01-10'), undefined)
  ph.addPerformance(record({ id: 'r2' }), store)
  assert.equal(ph.readPerformances(store).length, 2)
})

test('void is soft, is excluded from counts, and survives a merge with an older copy', () => {
  const store = new MemoryStorage()
  const original = record()
  ph.addPerformance(original, store)
  assert.equal(ph.voidPerformance('r1', store, new Date('2027-01-04T00:00:00Z')), true)
  const stored = ph.readPerformances(store)
  assert.equal(stored.length, 1)
  assert.ok(stored[0].voidedAt)
  assert.equal(ph.computePerformanceStats(stored).sessions, 0)
  ph.writePerformances([original], store)
  assert.ok(ph.readPerformances(store)[0].voidedAt, 'restoring an older copy must not undo a void')
})

test('merge is a union by id and idempotent', () => {
  const a = [record({ id: 'a' })]
  const b = [record({ id: 'a' }), record({ id: 'b', performedOn: '2027-01-10' })]
  const once = ph.mergePerformances(a, b)
  assert.deepEqual(ph.mergePerformances(once, b), once)
  assert.deepEqual(once.map(r => r.id), ['a', 'b'])
})

test('stats are deterministic, count played entries only, and filter by year string', () => {
  const rs = [
    record({ id: 'a', performedOn: '2027-01-03' }),
    record({ id: 'b', performedOn: '2027-01-10', skippedEntryIds: new Set(['e2']) }),
    record({ id: 'c', performedOn: '2026-12-27' }),
  ]
  const all = ph.computePerformanceStats(rs)
  const y27 = ph.computePerformanceStats(rs, 2027)
  assert.equal(all.sessions, 3)
  assert.equal(y27.sessions, 2)
  assert.equal(y27.songsPerformed, 3)
  assert.equal(y27.uniqueSongs, 2)
  assert.equal(y27.songCounts[0].title, 'Amazing Grace')
  assert.deepEqual(ph.computePerformanceStats([...rs].reverse(), 2027), y27)
})

test('validation rejects malformed records and bad dates', () => {
  assert.equal(ph.isValidPerformanceDate('2027-02-30'), false)
  assert.equal(ph.isValidPerformanceDate('2027-02-28'), true)
  assert.equal(ph.sanitizePerformances([record(), { id: 'x' }]).rejected, 1)
  assert.equal(ph.addPerformance({ ...record(), performedOn: 'nope' }, new MemoryStorage()), false)
})

test('backup round trip keeps performances; a backup without them is unchanged', () => {
  const r = record()
  const withPerf = jb.buildVerifiedBackup(songs, [setlist], '1.0.0', undefined, undefined, [r])
  const parsed = jb.parseBackupJson(withPerf.json, { mode: 'replace' })
  assert.equal(parsed.isValid, true, parsed.error)
  assert.deepEqual(parsed.performances, [r])
  assert.deepEqual(parsed.ignoredFields, [])
  const without = jb.buildVerifiedBackup(songs, [setlist], '1.0.0', undefined, undefined, [])
  assert.equal(JSON.parse(without.json).performances, undefined)
  assert.equal(jb.parseBackupJson(without.json, { mode: 'replace' }).performances, undefined)
})

test('backup with a damaged performance record is rejected, not partly restored', () => {
  const backup = JSON.parse(jb.buildVerifiedBackup(songs, [setlist], '1.0.0', undefined, undefined, [record()]).json)
  backup.performances.push({ id: 'broken' })
  const parsed = jb.parseBackupJson(JSON.stringify(backup), { mode: 'replace' })
  assert.equal(parsed.isValid, false)
  assert.match(parsed.error, /performances/)
})

test('restoring the same backup twice does not duplicate history', () => {
  const store = new MemoryStorage()
  const r = record()
  ph.writePerformances([r], store)
  ph.writePerformances([r], store)
  assert.equal(ph.readPerformances(store).length, 1)
})

test('only the Mark as Performed dialog and restore paths write history; no network code', () => {
  const root = path.join(__dirname, '..', 'src')
  const writers = []
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).forEach(entry => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return walk(full)
    if (!/\.(ts|tsx)$/.test(entry.name)) return
    const text = fs.readFileSync(full, 'utf8')
    if (/\b(addPerformance|voidPerformance|writePerformances)\(/.test(text) && !full.endsWith('performanceHistory.ts')) writers.push(path.relative(root, full).replaceAll('\\', '/'))
  })
  walk(root)
  assert.deepEqual(writers.sort(), ['components/DeviceBackupCard.tsx', 'components/ImportDialogModal.tsx', 'components/PerformanceDialog.tsx'])
  const source = fs.readFileSync(path.join(root, 'utils', 'performanceHistory.ts'), 'utf8')
  assert.doesNotMatch(source, /\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon/)
})

test('song report: performed songs only, by year and month, with highlights; void and skipped never count', () => {
  const { buildSongReport } = require('../src/utils/performanceReport.ts')
  const rs = [
    record({ id: 'a', performedOn: '2027-01-03' }),
    record({ id: 'b', performedOn: '2027-01-10', skippedEntryIds: new Set(['e2']) }),
    record({ id: 'c', performedOn: '2026-12-27' }),
    record({ id: 'e', performedOn: '2027-03-07', skippedEntryIds: new Set(['e1']) }),
    { ...record({ id: 'd', performedOn: '2027-01-17' }), voidedAt: '2027-01-18T00:00:00Z' },
  ]
  const all = buildSongReport(rs)
  assert.deepEqual(all.years, [2027, 2026])
  assert.equal(all.rows.find(r => r.title === 'Amazing Grace').count, 3)
  assert.equal(all.rows.find(r => r.title === 'Still').count, 3)
  assert.equal(all.rows.some(r => r.title === 'Missing Song'), false, 'songs never performed do not appear')
  const y27 = buildSongReport(rs, 2027)
  assert.equal(y27.sessions, 3)
  assert.equal(y27.rows.find(r => r.title === 'Amazing Grace').count, 2)
  assert.deepEqual(y27.months.map(m => [m.month, m.sessions, m.songsPerformed]), [[1, 2, 3], [3, 1, 1]])
  assert.equal(y27.highlights.mostActiveMonth, 1)
  assert.equal(y27.highlights.favoriteKey, 'A')
  const jan = buildSongReport(rs, 2027, 1)
  assert.equal(jan.sessions, 2)
  assert.equal(jan.months.length, 0)
  assert.deepEqual(jan.highlights.topSongs.map(s => s.title), ['Amazing Grace'])
  assert.deepEqual(buildSongReport(rs, 2027, 2).rows, [])
  // songs first performed in 2026-12 are not "new" in 2027
  assert.deepEqual(y27.highlights.newSongs, [])
  assert.equal(buildSongReport(rs, 2026).highlights.newSongs.length, 2)
  assert.deepEqual(buildSongReport([...rs].reverse(), 2027), y27)
})

test('CSV export: one row per song entry, period filter, quoting, formula guard, no voided records', () => {
  const { performancesToCsv, performanceCsvFileName, csvCell } = require('../src/utils/performanceCsv.ts')
  const tricky = { ...setlist, name: 'Sunday, "Main"' }
  const rs = [
    record({ id: 'a', performedOn: '2027-01-03', setlist: tricky, skippedEntryIds: new Set(['e2']) }),
    record({ id: 'b', performedOn: '2027-02-07' }),
    { ...record({ id: 'c', performedOn: '2027-01-10' }), voidedAt: '2027-01-11T00:00:00Z' },
  ]
  const jan = performancesToCsv(rs, 2027, 1)
  assert.equal(jan.charCodeAt(0), 0xFEFF)
  const lines = jan.slice(1).trim().split('\r\n')
  assert.equal(lines[0], 'date,setlist,position,song,artist,key,status,record_id')
  assert.equal(lines.length, 1 + 3)
  assert.match(lines[1], /^2027-01-03,"Sunday, ""Main""",1,Amazing Grace,Traditional,A,played,a$/)
  assert.match(lines[2], /,2,Still,Hillsong,D,skipped,a$/)
  assert.equal(performancesToCsv(rs, 2027).slice(1).trim().split('\r\n').length, 1 + 6)
  assert.equal(performancesToCsv(rs, 2027, 3).slice(1).trim(), 'date,setlist,position,song,artist,key,status,record_id')
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"')
  assert.equal(csvCell('-5'), "'-5")
  assert.equal(performanceCsvFileName(), 'gtar-performances-all-time.csv')
  assert.equal(performanceCsvFileName(2027, 3), 'gtar-performances-2027-03.csv')
  assert.equal(performancesToCsv(rs, 2027, 1), performancesToCsv([...rs].reverse(), 2027, 1))
})
