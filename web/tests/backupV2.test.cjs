// #251 Cloud V2 P0: backup schema v2, verified export (share / download / copy), restore choices,
// restore verification, safety snapshot fallback and backup status.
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
const React = require('react')
const { act } = React
const { createRoot } = require('react-dom/client')
const { makeLibrary, QuotaStorage } = require('./helpers/syntheticSongbook.cjs')
const { FakeLockManager, installNavigatorLocks } = require('./helpers/fakeLocks.cjs')
// Settings restore requires Web Locks (#257); tests share one origin-wide lock manager like real tabs.
const sharedLocks = installNavigatorLocks()

class MemoryStorage extends QuotaStorage { constructor() { super(Number.MAX_SAFE_INTEGER) } }
global.localStorage = new MemoryStorage()

const jb = require('../src/utils/jsonBackup.ts')
const bs = require('../src/utils/backupSettings.ts')
const status = require('../src/utils/backupStatus.ts')
const ex = require('../src/utils/backupExport.ts')
const { persistLibrary, readPersistedLibrary, LIBRARY_KEY, inspectRecovery } = require('../src/utils/syncJournal.ts')
const { mergeBackupLibrary } = require('../src/utils/setlistSongs.ts')
const { mergeImportedSetlists } = require('../src/utils/importIdentity.ts')
/** The App's smart-merge persistence (useLibraryImports.handleSmartMerge), for dialog tests. */
function appMerge(storage = localStorage) {
  return (songs, setlists) => {
    const before = readPersistedLibrary(storage) ?? { songs: [], setlists: [] }
    const merged = mergeBackupLibrary(before.songs, songs, setlists)
    persistLibrary({ songs: merged.songs, setlists: mergeImportedSetlists(before.setlists, merged.setlists) }, storage, { force: true })
  }
}
const { DeviceBackupCard } = require('../src/components/DeviceBackupCard.tsx')

const palette = (bg = '#123456') => ({ bgHex: bg, textHex: '#ffffff', chordHex: '#abcdef', sectionHex: '#654321', headerBg: '#112233' })
/** Every backed-up key with a non-default valid value, in the exact runtime encoding. */
function fullSettingsStorage(storage = new MemoryStorage()) {
  const raw = {
    [bs.SETTINGS_KEYS.themeMode]: 'azure-stage',
    [bs.THEME_MODE_ASSIGNMENTS_KEY]: JSON.stringify({ light: 'paper-light', dark: 'azure-stage' }),
    [bs.SETTINGS_KEYS.customThemeColors]: JSON.stringify(palette()),
    [bs.SETTINGS_KEYS.factoryThemeOverrides]: JSON.stringify({ 'paper-light': { ...palette('#445566'), identity: { factoryId: 'paper-light', displayName: 'Mine' } } }),
    [bs.SETTINGS_KEYS.fontStyle]: 'serif',
    [bs.SETTINGS_KEYS.isTwoColumn]: 'true',
    [bs.SETTINGS_KEYS.fontSizePx]: '31',
    [bs.SETTINGS_KEYS.scrollSpeed]: '77',
    gtar_standalone_custom_theme_colors: JSON.stringify(palette('#0a0b0c')),
    gtar_stage_chord_scale: '1.2',
    gtar_stage_font_weight: 'bold',
    gtar_stage_line_spacing: 'relaxed',
    gtar_stage_notation: 'numbers',
    gtar_tv_font_size: '44',
    gtar_edge_swipe_panel: 'true',
    gtar_songbook_sort: 'artist',
    gtar_songbook_filter_metadata: 'NEEDS_METADATA',
    gtar_songbook_filter_setlist: 'set-7',
    gtar_songbook_setlists_collapsed: 'true',
    gtar_songbook_songs_collapsed: 'false',
  }
  for (const [k, v] of Object.entries(raw)) storage.setItem(k, v)
  return { storage, raw }
}
const APPEARANCE_KEYS = [...Object.values(bs.SETTINGS_KEYS), ...Object.values(bs.APPEARANCE_EXTRA_SETTINGS).map(s => s.key)]
const PREFERENCE_KEYS = Object.values(bs.PREFERENCE_SETTINGS).map(s => s.key)
/** Device/session state that must never enter a backup. */
const EXCLUDED = {
  gtar_auth_session: JSON.stringify({ user: { id: 'SECRET-owner-id' }, sessionToken: 'SECRET-auth-token' }), gtar_google_session: 'SECRET-google', gtar_web_debug_logs: '[{"message":"SECRET-log"}]',
  'gtar_sync_recovery:x': 'SECRET-recovery', gtar_records_sync_v1: 'SECRET-records', gtar_cloud_sync_base: 'SECRET-base',
  gtar_cloud_sync_meta: 'SECRET-meta', gtar_library_owner_v1: JSON.stringify({ v: 1, userId: 'SECRET-owner-id', env: 'unknown', boundAt: 1, reason: 'confirmed' }), gtar_band_sync_leader_ip: 'SECRET-ip',
  gtar_stage_dock_pos: 'SECRET-dock', gtar_cast_session_id: 'SECRET-cast', gtar_debug_logs_enabled: 'SECRET-logs-on',
  gtar_backup_status_v1: '{"SECRET":"status"}', gtar_backup_reminder_v1: '{"SECRET":"reminder"}', gtar_pending_share_token: 'SECRET-share',
}

test('the backup keys are exactly the documented appearance + preference keys', async () => {
  assert.deepEqual(new Set(bs.backupSettingsStorageKeys()), new Set([...APPEARANCE_KEYS, ...PREFERENCE_KEYS]))
  const { raw } = fullSettingsStorage()
  assert.deepEqual(new Set(Object.keys(raw)), new Set(bs.backupSettingsStorageKeys()))
})

test('values the app would ignore are not exported', async () => {
  const storage = new MemoryStorage()
  storage.setItem('gtar_stage_chord_scale', '9'); storage.setItem('gtar_tv_font_size', '20px'); storage.setItem('gtar_edge_swipe_panel', 'yes')
  storage.setItem('gtar_songbook_sort', 'random'); storage.setItem('gtar_stage_font_weight', 'heavy')
  assert.deepEqual(bs.readBackupSettingsV2(storage), { appearance: {}, preferences: {} })
  assert.deepEqual(bs.inspectBackupSettingsV2(storage).unreadable, [])
})

// #453 S1 (replaces "malformed v1 storage still blocks export"): one damaged appearance key is left out and named.
function damagedSettingsStorage(storage = new MemoryStorage()) {
  storage.setItem(bs.SETTINGS_KEYS.themeMode, 'azure-stage')
  storage.setItem(bs.SETTINGS_KEYS.customThemeColors, '{broken')
  storage.setItem(bs.SETTINGS_KEYS.fontSizePx, 'abc')
  storage.setItem(bs.SETTINGS_KEYS.scrollSpeed, '77')
  storage.setItem(bs.SETTINGS_KEYS.fontStyle, 'serif')
  storage.setItem('gtar_songbook_sort', 'artist')
  return storage
}
const DAMAGED_KEYS = [bs.SETTINGS_KEYS.customThemeColors, bs.SETTINGS_KEYS.fontSizePx]
test('#453 S1: a malformed appearance key is skipped and reported; the valid settings are still read', async () => {
  const storage = damagedSettingsStorage()
  const expected = { appearance: { themeMode: 'azure-stage', stageSettings: { fontStyle: 'serif', scrollSpeed: 77 } }, preferences: { songbookSort: 'artist' } }
  const read = bs.inspectBackupSettingsV2(storage)
  assert.deepEqual(read.settings, expected)
  assert.deepEqual(read.unreadable, DAMAGED_KEYS)
  assert.deepEqual(bs.readBackupSettingsV2(storage), expected)
  assert.deepEqual(bs.validateBackupSettingsV2(read.settings), [])
  // S5: the App and Stage settings reload read the same way and no longer throw.
  assert.deepEqual(bs.readBackupSettings(storage), expected.appearance)
  // Out-of-range and wrong-type values count as unreadable too; every other key is unaffected.
  for (const [key, bad] of [[bs.SETTINGS_KEYS.themeMode, 'no-such-theme'], [bs.SETTINGS_KEYS.scrollSpeed, '100000'], [bs.SETTINGS_KEYS.isTwoColumn, '"yes"'],
    [bs.SETTINGS_KEYS.fontStyle, 'comic'], [bs.SETTINGS_KEYS.factoryThemeOverrides, '[]'], [bs.SETTINGS_KEYS.customThemeColors, JSON.stringify({ bgHex: 'red' })]]) {
    const { storage: full, raw } = fullSettingsStorage()
    const all = bs.readBackupSettingsV2(full)
    full.setItem(key, bad)
    const partial = bs.inspectBackupSettingsV2(full)
    assert.deepEqual(partial.unreadable, [key], key)
    full.setItem(key, raw[key])
    assert.deepEqual(bs.readBackupSettingsV2(full), all)
    assert.equal(stableCount(partial.settings), stableCount(all) - 1, `${key}: exactly one setting left out`)
  }
})
const stableCount = settings => Object.keys(settings.appearance).filter(k => k !== 'stageSettings').length + Object.keys(settings.appearance.stageSettings ?? {}).length + Object.keys(settings.preferences).length

test('#453 S1: export with a malformed appearance key still produces a verified backup with songs and valid settings', async () => {
  const prior = global.localStorage
  global.localStorage = damagedSettingsStorage()
  try {
    const backup = jb.buildVerifiedBackup([{ id: 'a', title: 'A', artist: '', rawContent: '[C]a' }], [])
    assert.deepEqual(backup.unreadableSettings, DAMAGED_KEYS)
    const parsed = jb.parseBackupJson(backup.json)
    assert.equal(parsed.isValid, true, parsed.error)
    assert.deepEqual(parsed.songs.map(s => s.id), ['a'])
    assert.deepEqual(parsed.settings, { appearance: { themeMode: 'azure-stage', stageSettings: { fontStyle: 'serif', scrollSpeed: 77 } }, preferences: { songbookSort: 'artist' } })
    assert.deepEqual(DAMAGED_KEYS.map(key => global.localStorage.getItem(key)), ['{broken', 'abc'], 'export never repairs or removes the stored values')
    global.localStorage = new MemoryStorage()
    assert.deepEqual(jb.buildVerifiedBackup([], []).unreadableSettings, [])
  } finally { global.localStorage = prior }
})

test('v1 backups still import: all v1 settings become appearance and restore to the same keys', async () => {
  const v1 = { app: 'GTAR', schemaVersion: 1, version: '1.1.139', exportType: 'FULL_BACKUP', songCount: 1, setlistCount: 0, trashCount: 0,
    themeMode: 'paper-light', customThemeColors: palette(), stageSettings: { fontStyle: 'mono', fontSizePx: 20, isTwoColumn: true, scrollSpeed: 40 },
    songs: [{ id: 'a', title: 'A', artist: '', rawContent: '[C]a' }], setlists: [] }
  const parsed = jb.parseBackupJson(JSON.stringify(v1))
  assert.equal(parsed.isValid, true, parsed.error)
  assert.equal(parsed.metadata.schemaVersion, 1)
  assert.deepEqual(parsed.settings.preferences, {})
  assert.equal(parsed.settings.appearance.themeMode, 'paper-light')
  assert.deepEqual(parsed.stageSettings, v1.stageSettings) // legacy fields stay on the result for older callers
  const legacy = new MemoryStorage(); const v2 = new MemoryStorage()
  bs.restoreBackupSettings(parsed, legacy)
  await bs.restoreBackupSettingsV2(parsed.settings, bs.DEFAULT_SETTINGS_RESTORE_CHOICE, v2)
  v2.removeItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY)
  assert.deepEqual([...v2.map], [...legacy.map])
  // Unversioned (pre-schema) song arrays still import.
  assert.equal(jb.parseBackupJson(JSON.stringify([{ id: 'x', title: 'X', rawContent: '' }])).isValid, true)
})

test('invalid, incomplete and corrupted backups are rejected before any write', async () => {
  const good = JSON.parse(JSON.stringify(jb.createBackupPayload([{ id: 'a', title: 'A', rawContent: 'x' }], [])))
  const cases = [
    ['truncated', JSON.stringify(good).slice(0, -20)],
    ['not json', 'GTAR backup'],
    ['future schema', JSON.stringify({ ...good, schemaVersion: 3 })],
    ['v2 with top-level v1 settings', JSON.stringify({ ...good, themeMode: 'paper-light' })],
    ['settings object in v1', JSON.stringify({ ...good, schemaVersion: 1 })],
    ['unknown settings group', JSON.stringify({ ...good, settings: { ...good.settings, secrets: {} } })],
    ['unknown appearance field', JSON.stringify({ ...good, settings: { appearance: { glow: 1 }, preferences: {} } })],
    ['invalid preference', JSON.stringify({ ...good, settings: { appearance: {}, preferences: { songbookSort: 'random' } } })],
    ['invalid chord scale', JSON.stringify({ ...good, settings: { appearance: { chordScale: 2 }, preferences: {} } })],
    ['palette with identity as standalone', JSON.stringify({ ...good, settings: { appearance: { standaloneCustomThemeColors: { ...palette(), identity: { factoryId: 'paper-light', displayName: 'x' } } }, preferences: {} } })],
    ['songs not an array', JSON.stringify({ ...good, songs: {} })],
    ['malformed song', JSON.stringify({ ...good, songs: [{ id: 'a', title: '', rawContent: 1 }] })],
    ['dangling setlist ref', JSON.stringify({ ...good, setlists: [{ id: 's', name: 'S', songs: [{ id: 'missing', title: 'M' }] }] })],
  ]
  for (const [label, text] of cases) {
    const parsed = jb.parseBackupJson(text)
    assert.equal(parsed.isValid, false, label)
    assert.deepEqual(parsed.songs, [], label)
    assert.equal(typeof parsed.error, 'string', label)
  }
  const storage = { setItem() { assert.fail('wrote settings') }, getItem: () => null }
  await assert.rejects(() => bs.restoreBackupSettingsV2({ appearance: { glow: 1 }, preferences: {} }, { appearance: true, preferences: true }, storage))
})

test('fields this version does not know are reported, not silently dropped', async () => {
  const payload = JSON.parse(JSON.stringify(jb.createBackupPayload([{ id: 'a', title: 'A', rawContent: 'x' }], [{ id: 's', name: 'S', songs: [{ id: 'a', title: 'A' }] }])))
  delete payload.contentFingerprint // a hand-made or older file; an edited v2 file with a fingerprint is rejected (F4)
  payload.futureThing = 1; payload.songs[0].mood = 'happy'; payload.setlists[0].color = 'red'; payload.setlists[0].songs[0].note = 'n'
  const parsed = jb.parseBackupJson(JSON.stringify(payload))
  assert.equal(parsed.isValid, true, parsed.error)
  assert.deepEqual(parsed.ignoredFields, ['futureThing', 'setlists[].color', 'setlists[].songs[].note', 'songs[].mood'])
})

test('legacy setlists[].songIds is reported as a skipped legacy field, not as unknown data, and no setlist song is lost', () => {
  global.localStorage = new MemoryStorage()
  const payload = jb.createBackupPayload([{ id: 'a', title: 'A', rawContent: 'x' }], [{ id: 's1', name: 'Set', createdAt: 1, songs: [{ id: 'a', title: 'A' }] }])
  delete payload.contentFingerprint // hand-made fixture, as in the unknown-fields test above
  payload.setlists[0].songIds = ['stale-id-1']
  payload.futureThing = 1
  const parsed = jb.parseBackupJson(JSON.stringify(payload))
  assert.equal(parsed.isValid, true, parsed.error)
  assert.deepEqual(parsed.legacyFields, ['setlists[].songIds'])
  assert.deepEqual(parsed.ignoredFields, ['futureThing'])
  assert.equal(parsed.setlists.length, 1)
  assert.equal(parsed.setlists[0].songs.length, 1)
})

test('verification refuses bytes that do not restore to the same library', async () => {
  global.localStorage = new MemoryStorage()
  const payload = jb.createBackupPayload([{ id: 'a', title: 'A', rawContent: 'x' }, { id: 'b', title: 'B', rawContent: 'y', isDeleted: true }], [])
  const json = JSON.stringify(payload)
  assert.deepEqual(jb.verifyBackupJson(json, payload), { songs: 1, trash: 1, setlists: 0 })
  assert.throws(() => jb.verifyBackupJson(json.replace('"x"', '"z"'), payload), /verification failed.*contentFingerprint/s)
  assert.throws(() => jb.verifyBackupJson(JSON.stringify({ ...payload, songs: payload.songs.slice(0, 1) }), payload), /verification failed/)
  const noPrint = { ...payload }; delete noPrint.contentFingerprint
  assert.throws(() => jb.verifyBackupJson(JSON.stringify(noPrint).replace('"x"', '"z"'), noPrint), /songs differ/)
  assert.throws(() => jb.verifyBackupJson(json.slice(0, -2), payload), /verification failed/)
})

// Share sheet / download / copy paths
function fakeEnv({ canShare = true, shareError, clipboard = true, isActive, storage } = {}) {
  const calls = { share: 0, downloads: [], copied: null }
  const env = {
    makeFile: (json, name) => ({ name, size: json.length }),
    download: (json, name) => calls.downloads.push(name),
    ...(storage ? { storage } : {}),
    navigator: {
      canShare: () => canShare,
      share: async () => { calls.share++; if (typeof shareError === 'function') { const e = shareError(calls.share); if (e) throw e } else if (shareError) throw shareError },
      ...(isActive !== undefined ? { userActivation: { isActive } } : {}),
      ...(clipboard ? { clipboard: { writeText: async text => { calls.copied = text } } } : {}),
    },
  }
  return { env, calls }
}
const named = name => Object.assign(new Error(name), { name })
function smallBackup() {
  global.localStorage = new MemoryStorage()
  return jb.buildVerifiedBackup([{ id: 'a', title: 'A', rawContent: 'x' }], [])
}

test('share supported → shared and status recorded; nothing downloaded', async () => {
  const backup = smallBackup()
  const { env, calls } = fakeEnv()
  assert.equal(ex.canShareBackupFile(backup, env), true)
  assert.deepEqual(await ex.shareOrDownloadBackup(backup, env), { kind: 'shared' })
  assert.equal(calls.share, 1); assert.deepEqual(calls.downloads, [])
  const saved = status.readBackupStatus()
  assert.equal(saved.delivery, 'share'); assert.equal(saved.songs, 1); assert.equal(saved.fingerprint, backup.fingerprint)
  assert.equal(saved.schemaVersion, 2)
  assert.equal(JSON.stringify(saved).includes('rawContent'), false)
})

test('share unsupported → download fallback; share failure → download; cancel → nothing recorded', async () => {
  let backup = smallBackup()
  let { env, calls } = fakeEnv({ canShare: false })
  assert.deepEqual(await ex.shareOrDownloadBackup(backup, env), { kind: 'downloaded', reason: 'share-unavailable' })
  assert.deepEqual(calls.downloads, [backup.fileName]); assert.equal(calls.share, 0)
  assert.equal(status.readBackupStatus().delivery, 'download')

  backup = smallBackup(); ({ env, calls } = fakeEnv({ shareError: new TypeError('boom') }))
  assert.deepEqual(await ex.shareOrDownloadBackup(backup, env), { kind: 'downloaded', reason: 'share-failed', shareErrorName: 'TypeError' })
  assert.equal(calls.downloads.length, 1)

  backup = smallBackup(); ({ env, calls } = fakeEnv({ shareError: named('AbortError') }))
  assert.deepEqual(await ex.shareOrDownloadBackup(backup, env), { kind: 'share-cancelled' })
  assert.deepEqual(calls.downloads, []); assert.equal(status.readBackupStatus(), null)

  // No navigator.share at all (older desktop browsers).
  backup = smallBackup()
  const downloads = []
  assert.equal((await ex.shareOrDownloadBackup(backup, { navigator: {}, download: (_j, n) => downloads.push(n) })).kind, 'downloaded')
  assert.equal(downloads.length, 1)
})

test('NotAllowedError keeps the verified file for one more tap, then falls back to download if still rejected', async () => {
  const backup = smallBackup()
  const { env, calls } = fakeEnv({ shareError: n => n === 1 ? named('NotAllowedError') : null })
  assert.deepEqual(await ex.shareOrDownloadBackup(backup, env), { kind: 'needs-tap' })
  assert.equal(status.readBackupStatus(), null)
  assert.deepEqual(await ex.shareOrDownloadBackup(backup, env, { allowNeedsTap: false }), { kind: 'shared' })
  assert.equal(calls.share, 2); assert.deepEqual(calls.downloads, [])

  const persistentReject = fakeEnv({ shareError: named('NotAllowedError') })
  assert.deepEqual(await ex.shareOrDownloadBackup(backup, persistentReject.env), { kind: 'needs-tap' })
  assert.deepEqual(await ex.shareOrDownloadBackup(backup, persistentReject.env, { allowNeedsTap: false }), { kind: 'downloaded', reason: 'share-failed', shareErrorName: 'NotAllowedError' })
  assert.equal(persistentReject.calls.share, 2)
  assert.deepEqual(persistentReject.calls.downloads, [backup.fileName])
})

test('supportsBackupFileShare reflects file-sharing capability safely', () => {
  global.localStorage = new MemoryStorage()
  assert.equal(ex.supportsBackupFileShare({ navigator: { share: async () => {}, canShare: () => true } }), true)
  assert.equal(ex.supportsBackupFileShare({ navigator: { share: async () => {}, canShare: () => false } }), false)
  assert.equal(ex.supportsBackupFileShare({ navigator: {} }), false)
  assert.equal(ex.supportsBackupFileShare({ navigator: { share: async () => {}, canShare: () => { throw new Error('boom') } } }), false)
})

test('#676: NotAllowedError with active userActivation falls back to download immediately, persists denial, and skips needs-tap', async () => {
  const backup = smallBackup()
  const { env, calls } = fakeEnv({ shareError: named('NotAllowedError'), isActive: true })
  const outcome = await ex.shareOrDownloadBackup(backup, env)
  assert.deepEqual(outcome, { kind: 'downloaded', reason: 'share-failed', shareDenied: true, shareErrorName: 'NotAllowedError' })
  assert.equal(calls.share, 1)
  assert.deepEqual(calls.downloads, [backup.fileName])
  assert.equal(localStorage.getItem(ex.BACKUP_SHARE_DENIED_KEY), '1')
  assert.equal(ex.supportsBackupFileShare(env), false)
  assert.equal(status.readBackupStatus().delivery, 'download')

  // Subsequent calls respect persisted denial without invoking navigator.share again.
  const second = await ex.shareOrDownloadBackup(backup, env)
  assert.deepEqual(second, { kind: 'downloaded', reason: 'share-unavailable' })
  assert.equal(calls.share, 1)
  assert.deepEqual(calls.downloads, [backup.fileName, backup.fileName])
})

test('#676: NotAllowedError without active userActivation keeps single needs-tap; InvalidStateError downloads without persisting denial', async () => {
  let backup = smallBackup()
  const inactive = fakeEnv({ shareError: n => n === 1 ? named('NotAllowedError') : null, isActive: false })
  assert.deepEqual(await ex.shareOrDownloadBackup(backup, inactive.env), { kind: 'needs-tap' })
  assert.equal(localStorage.getItem(ex.BACKUP_SHARE_DENIED_KEY), null)
  assert.deepEqual(await ex.shareOrDownloadBackup(backup, inactive.env, { allowNeedsTap: false }), { kind: 'shared' })
  assert.equal(inactive.calls.share, 2)
  assert.deepEqual(inactive.calls.downloads, [])

  backup = smallBackup()
  const invalidState = fakeEnv({ shareError: named('InvalidStateError'), isActive: true })
  assert.deepEqual(await ex.shareOrDownloadBackup(backup, invalidState.env), { kind: 'downloaded', reason: 'share-failed', shareErrorName: 'InvalidStateError' })
  assert.equal(invalidState.calls.share, 1)
  assert.deepEqual(invalidState.calls.downloads, [backup.fileName])
  assert.equal(localStorage.getItem(ex.BACKUP_SHARE_DENIED_KEY), null)
  assert.equal(ex.supportsBackupFileShare(invalidState.env), true)
})

test('#676: storage-unavailable path handles throwing getItem/setItem without failing export', async () => {
  const backup = smallBackup()
  const brokenStorage = {
    getItem() { throw new Error('storage disabled') },
    setItem() { throw new Error('storage disabled') },
  }
  const { env, calls } = fakeEnv({ shareError: named('NotAllowedError'), isActive: true, storage: brokenStorage })
  assert.equal(ex.supportsBackupFileShare(env), true)
  const outcome = await ex.shareOrDownloadBackup(backup, env)
  assert.deepEqual(outcome, { kind: 'downloaded', reason: 'share-failed', shareDenied: true, shareErrorName: 'NotAllowedError' })
  assert.equal(calls.share, 1)
  assert.deepEqual(calls.downloads, [backup.fileName])
})

test('Copy JSON only for small backups and only reports success after the clipboard accepted it', async () => {
  const backup = smallBackup()
  const { env, calls } = fakeEnv()
  assert.deepEqual(await ex.copyBackup(backup, env), { kind: 'copied' })
  assert.equal(calls.copied, backup.json)
  const big = { ...backup, bytes: jb.COPY_JSON_MAX_BYTES + 1 }
  assert.equal(ex.canCopyBackup(big), false)
  assert.equal((await ex.copyBackup(big, env)).kind, 'failed')
  assert.equal((await ex.copyBackup(backup, fakeEnv({ clipboard: false }).env)).kind, 'failed')
})

test('safety snapshot falls back to a verified recovery archive when the single snapshot does not fit', async () => {
  class SnapshotQuota extends MemoryStorage {
    setItem(k, v) { if (k === jb.RESTORE_SNAPSHOT_KEY) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); super.setItem(k, v) }
  }
  const storage = new SnapshotQuota()
  const library = { songs: [{ id: 'a', title: 'A', rawContent: 'x' }], setlists: [] }
  persistLibrary(library, storage)
  const result = await ex.ensureRestoreSafetySnapshot(library, storage)
  assert.equal(result.location, 'recovery-archive')
  assert.match(result.key, /^gtar_sync_recovery:restore-snapshot:/)
  assert.deepEqual(JSON.parse(storage.getItem(result.key)).local, library)
  // #257 review: the archive is in a format Recovery Review reads (not "invalid").
  const review = inspectRecovery(storage)
  const source = review.sources.find(item => item.key === result.key)
  assert.ok(source, 'archive listed in recovery review')
  assert.notEqual(source.status, 'invalid')
  // Neither fits: throws, nothing changes.
  const none = new QuotaStorage(10)
  await assert.rejects(ex.ensureRestoreSafetySnapshot(library, none), /safety snapshot/)
  assert.equal(none.length, 0)
})

test('verifyRestoredLibrary compares the complete canonical library (replace and merge)', async () => {
  const a = { id: 'a', title: 'A', artist: '', key: 'G', capo: '', bpm: '120', format: 'CHORD_PRO', transposeOffset: 0, rawContent: 'x', tags: 't1' }
  const b = { ...a, id: 'b', title: 'B', rawContent: 'y', tags: undefined }
  const sl = { id: 's', name: 'S', songs: [{ id: 'a', title: 'A', artist: '' }, { id: 'b', title: 'B', artist: '' }] }
  const empty = new MemoryStorage()
  assert.match(ex.verifyRestoredLibrary({ songs: [], setlists: [] }, { songs: [a], setlists: [] }, 'replace', empty)[0], /could not be read back/)
  for (const mode of ['replace', 'merge']) {
    const before = { songs: [{ ...a, id: 'keep', title: 'Keep' }], setlists: [] }
    const incoming = { songs: [a, b], setlists: [sl] }
    const good = ex.expectedRestoredLibrary(before, incoming, mode)
    const storage = new MemoryStorage()
    persistLibrary(good, storage)
    assert.deepEqual(ex.verifyRestoredLibrary(before, incoming, mode, storage), [], mode)
    const faults = {
      key: lib => { lib.songs.find(s => s.id === 'a').key = 'A' },
      tags: lib => { delete lib.songs.find(s => s.id === 'a').tags },
      transpose: lib => { lib.songs.find(s => s.id === 'a').transposeOffset = 2 },
      content: lib => { lib.songs.find(s => s.id === 'b').rawContent = 'y!' },
      trash: lib => { lib.songs.find(s => s.id === 'b').isDeleted = true },
      'setlist name': lib => { lib.setlists[0].name = 'Renamed' },
      membership: lib => { lib.setlists[0].songs.pop() },
      reference: lib => { lib.setlists[0].songs[1] = { id: 'a', title: 'A', artist: '' } },
      'reference order': lib => { lib.setlists[0].songs.reverse() },
      'song order': lib => { lib.songs.reverse() },
      'missing song': lib => { lib.songs = lib.songs.filter(s => s.id !== 'b'); lib.setlists[0].songs.pop() },
      'extra song': lib => { lib.songs.push({ ...a, id: 'z', title: 'Z' }) },
      'missing setlist': lib => { lib.setlists = [] },
      'other song changed (merge damage)': lib => { const k = lib.songs.find(s => s.id === 'keep'); if (k) k.title = 'Changed'; else lib.songs[0].artist = 'X' },
    }
    for (const [label, mutate] of Object.entries(faults)) {
      const bad = JSON.parse(JSON.stringify(good))
      mutate(bad)
      const store = new MemoryStorage()
      persistLibrary(bad, store, { force: true })
      const problems = ex.verifyRestoredLibrary(before, incoming, mode, store)
      assert.ok(problems.length > 0, `${mode}: ${label} must fail verification`)
    }
  }
  const store = new MemoryStorage()
  const bad = { songs: [{ ...a, key: 'A' }], setlists: [] }
  persistLibrary(bad, store)
  assert.match(ex.verifyRestoredLibrary({ songs: [], setlists: [] }, { songs: [a], setlists: [] }, 'replace', store)[0], /song a differs in key/)
})

// Dialog flows
function withJsdom(fn) {
  return async () => {
    const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://gtar.test/' })
    const prior = { window: global.window, document: global.document, localStorage: global.localStorage }
    Object.assign(global, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, IS_REACT_ACT_ENVIRONMENT: true })
    const timers = new Set(), realSet = global.setTimeout, realClear = global.clearTimeout
    global.setTimeout = (cb, ms, ...args) => { const id = realSet(() => { timers.delete(id); cb(...args) }, ms); timers.add(id); return id }
    global.clearTimeout = id => { timers.delete(id); realClear(id) }
    const root = createRoot(document.getElementById('root'))
    try { await fn({ dom, root }) } finally {
      for (const id of timers) realClear(id)
      await act(async () => root.unmount())
      Object.assign(global, prior, { setTimeout: realSet, clearTimeout: realClear })
      dom.window.close()
    }
  }
}
const button = text => [...document.querySelectorAll('button')].find(b => b.textContent.includes(text))
const checkbox = text => [...document.querySelectorAll('label')].find(l => l.textContent.toLowerCase().includes(text.toLowerCase())).querySelector('input')
// #299: Restore from file → shared preview → Merge into device, or Replace device (then "Confirm replace").
async function pick(dom, mode, payload, beforeChoice) {
  await act(async () => button('Restore from file').click())
  const input = document.querySelector('input[type="file"]')
  Object.defineProperty(input, 'files', { configurable: true, value: [{ text: async () => JSON.stringify(payload) }] })
  await act(async () => input.dispatchEvent(new dom.window.Event('change', { bubbles: true })))
  if (!document.querySelector('[data-testid="restore-preview"]')) return
  if (beforeChoice) await beforeChoice()
  await act(async () => button(mode === 'replace' ? 'Replace device' : 'Merge into device').click())
}

const current = { id: 'cur', title: 'Current', artist: '', rawContent: '[G]current' }
const incoming = { id: 'inc', title: 'Incoming', artist: '', rawContent: '[C]incoming' }
for (const mode of ['replace', 'merge']) {
  test(`restore ${mode}: restores all supported settings in backup without category toggles, verified library, snapshot first (#436)`, withJsdom(async ({ dom, root }) => {
    // Source device: every setting set; build the file there.
    fullSettingsStorage(localStorage)
    const payload = JSON.parse(jb.buildVerifiedBackup([incoming], []).json)
    // Target device: different values everywhere, plus unrelated device state.
    localStorage.clear()
    const device = { [bs.SETTINGS_KEYS.themeMode]: 'oled-black', gtar_songbook_sort: 'date', gtar_stage_font_weight: 'medium', ...EXCLUDED }
    for (const [k, v] of Object.entries(device)) localStorage.setItem(k, v)
    persistLibrary({ songs: [current], setlists: [] })
    let snapshotBeforeWrite = false
    const save = (songs, setlists) => {
      snapshotBeforeWrite = !!localStorage.getItem(jb.RESTORE_SNAPSHOT_KEY)
      const base = mode === 'merge' ? [current] : []
      persistLibrary({ songs: [...base, ...songs], setlists }, localStorage, { force: true })
    }
    await act(async () => root.render(React.createElement(DeviceBackupCard, {
      isOpen: true, onClose: () => {}, allSongs: [current], setlists: [], onImportAllSongs: () => assert.fail('fallback'),
      onFullRestore: save, onSmartMerge: save,
    })))
    assert.equal(document.querySelector('[data-testid="restore-settings-choice"]'), null, 'no settings checkboxes')
    await pick(dom, mode, payload, async () => {
      assert.match(document.body.textContent, /This backup has 11 appearance and 6 preference settings/)
      assert.equal(document.querySelector('input[type="checkbox"]'), null, 'no category toggle checkboxes (#436)')
      assert.ok(document.querySelector('[data-testid="restore-settings-disclosure"]'), 'clear disclosure present')
    })
    if (mode === 'replace') await act(async () => button('Confirm replace').click())
    assert.match(document.body.textContent, /Backup restored: 1 songs, 0 setlists \(verified after saving\)/)
    assert.equal(snapshotBeforeWrite, true, 'verified safety snapshot exists before the library changes')
    assert.equal(JSON.parse(localStorage.getItem(jb.RESTORE_SNAPSHOT_KEY)).library.songs[0].id, 'cur')
    const ids = readPersistedLibrary().songs.map(s => s.id)
    assert.deepEqual(ids, mode === 'merge' ? ['cur', 'inc'] : ['inc'])
    const { raw } = fullSettingsStorage(new MemoryStorage())
    for (const key of APPEARANCE_KEYS) assert.equal(localStorage.getItem(key), raw[key], key)
    for (const key of PREFERENCE_KEYS) assert.equal(localStorage.getItem(key), raw[key], key)
    for (const [k, v] of Object.entries(EXCLUDED)) assert.equal(localStorage.getItem(k), v, `device state ${k} untouched`)
  }))
}

test('restore that does not read back correctly is not reported as success and leaves settings alone', withJsdom(async ({ dom, root }) => {
  persistLibrary({ songs: [current], setlists: [] })
  localStorage.setItem(bs.SETTINGS_KEYS.themeMode, 'oled-black')
  const payload = { songs: [incoming], setlists: [], themeMode: 'paper-light' }
  await act(async () => root.render(React.createElement(DeviceBackupCard, {
    isOpen: true, onClose: () => assert.fail('closed'), allSongs: [current], setlists: [], onImportAllSongs: () => {},
    onFullRestore: () => { /* claims success but saves nothing */ },
  })))
  await pick(dom, 'replace', payload)
  await act(async () => button('Confirm replace').click())
  assert.match(document.body.textContent, /Restore could not be verified: song order or membership differs/)
  assert.doesNotMatch(document.body.textContent, /Backup restored:/)
  assert.equal(localStorage.getItem(bs.SETTINGS_KEYS.themeMode), 'oled-black')
  assert.equal(JSON.parse(localStorage.getItem(jb.RESTORE_SNAPSHOT_KEY)).library.songs[0].id, 'cur')
  assert.equal(readPersistedLibrary().songs[0].id, 'cur')
}))

test('#453 D6: merge with a setlist changed on this device restores the rest, names the skipped setlist and still verifies', withJsdom(async ({ dom, root }) => {
  const ref = (s, list, position) => ({ id: s.id, title: s.title, artist: s.artist, entryId: `entry:${list}:${position}`, position })
  const list = (id, name, songs) => ({ id, name, createdAt: 1, songs: songs.map((s, i) => ref(s, id, i)) })
  const device = { songs: [current], setlists: [list('l1', 'Renamed on device', [current])] }
  persistLibrary(device)
  const payload = JSON.parse(jb.buildVerifiedBackup([current, incoming], [list('l1', 'Gig', [current]), list('l2', 'New', [incoming])]).json)
  await act(async () => root.render(React.createElement(DeviceBackupCard, {
    isOpen: true, onClose: () => {}, allSongs: device.songs, setlists: device.setlists, onImportAllSongs: () => assert.fail('fallback'), onSmartMerge: appMerge(),
  })))
  await pick(dom, 'merge', payload)
  const text = document.body.textContent
  assert.doesNotMatch(text, /revision conflict|Failed to restore|could not be verified/)
  assert.match(text, /Backup merged: 2 songs, 1 of 2 setlists \(verified after saving\)/)
  assert.match(text, /Kept as it is on this device \(changed since the backup was made\): "Renamed on device"/)
  const saved = readPersistedLibrary()
  assert.deepEqual(saved.songs.map(s => s.id), ['cur', 'inc'])
  assert.deepEqual(saved.setlists.map(l => [l.id, l.name]), [['l1', 'Renamed on device'], ['l2', 'New']])
  assert.equal(JSON.parse(localStorage.getItem(jb.RESTORE_SNAPSHOT_KEY)).library.setlists[0].name, 'Renamed on device')
}))

test('merge aborts with zero library change when the safety snapshot cannot be saved', withJsdom(async ({ dom, root }) => {
  const storage = new QuotaStorage(10)
  let merged = false
  await act(async () => root.render(React.createElement(DeviceBackupCard, {
    isOpen: true, onClose: () => {}, allSongs: [current], setlists: [], storage, onImportAllSongs: () => {},
    onSmartMerge: () => { merged = true },
  })))
  await pick(dom, 'merge', { songs: [incoming], setlists: [] })
  assert.match(document.body.textContent, /Restore aborted: pre-restore safety snapshot failed to save/)
  assert.equal(merged, false)
  assert.equal(storage.length, 0)
}))

test('dialog export: share sheet path with wording that never claims an upload', withJsdom(async ({ root }) => {
  persistLibrary({ songs: [current], setlists: [] })
  const { env, calls } = fakeEnv({ shareError: n => n === 1 ? named('NotAllowedError') : null })
  await act(async () => root.render(React.createElement(DeviceBackupCard, {
    isOpen: true, onClose: () => assert.fail('export must not auto-close'), allSongs: [current], setlists: [], onImportAllSongs: () => {}, exportEnv: env,
  })))
  // Let the opening's session reset run (the old "Export Backup" step used to give it this tick).
  await act(async () => new Promise(r => setTimeout(r, 5)))
  await act(async () => button('Save backup file').click())
  assert.match(document.body.textContent, /Tap "Open share sheet"/)
  assert.equal(status.readBackupStatus(), null)
  await act(async () => button('Open share sheet').click())
  assert.equal(calls.share, 2)
  const text = document.body.textContent
  assert.match(text, /Backup file verified \(1 songs, 0 setlists, 0 in trash/)
  assert.match(text, /GTAR cannot see where it was saved/)
  assert.doesNotMatch(text, /uploaded|synced|cloud backup complete/i)
  // #304: the device-only "last backup" line is gone (it never counted cloud backups).
  assert.equal(document.querySelector('[data-testid="backup-status"]'), null)
  // Download path from the same dialog.
  await act(async () => button('Download backup').click())
  assert.equal(calls.downloads.length, 1)
  assert.match(document.body.textContent, /handed to browser downloads/)
}))

test('dialog export: repeated NotAllowedError on Open share sheet falls back to download with clear feedback', withJsdom(async ({ root }) => {
  persistLibrary({ songs: [current], setlists: [] })
  const { env, calls } = fakeEnv({ shareError: named('NotAllowedError') })
  await act(async () => root.render(React.createElement(DeviceBackupCard, {
    isOpen: true, onClose: () => {}, allSongs: [current], setlists: [], onImportAllSongs: () => {}, exportEnv: env,
  })))
  await act(async () => new Promise(r => setTimeout(r, 5)))
  await act(async () => button('Save backup file').click())
  assert.ok(button('Open share sheet'))
  assert.match(document.body.textContent, /Tap "Open share sheet"/)
  assert.equal(calls.downloads.length, 0)

  await act(async () => button('Open share sheet').click())
  assert.equal(calls.share, 2)
  assert.equal(calls.downloads.length, 1)
  assert.match(document.body.textContent, /The share sheet failed \(NotAllowedError\), so Backup file verified/)
  assert.match(document.body.textContent, /handed to browser downloads/)
  assert.ok(button('Save backup file'), 'preparedBackup cleared after fallback download')
}))

test('dialog export: AbortError cancellation gives clear feedback without downloading', withJsdom(async ({ root }) => {
  persistLibrary({ songs: [current], setlists: [] })
  const { env, calls } = fakeEnv({ shareError: n => n === 1 ? named('NotAllowedError') : named('AbortError') })
  await act(async () => root.render(React.createElement(DeviceBackupCard, {
    isOpen: true, onClose: () => {}, allSongs: [current], setlists: [], onImportAllSongs: () => {}, exportEnv: env,
  })))
  await act(async () => new Promise(r => setTimeout(r, 5)))
  await act(async () => button('Save backup file').click())
  assert.ok(button('Open share sheet'))
  await act(async () => button('Open share sheet').click())
  assert.equal(calls.share, 2)
  assert.equal(calls.downloads.length, 0)
  assert.equal(status.readBackupStatus(), null)
  assert.match(document.body.textContent, /Share cancelled\. No backup was saved\./)
  assert.ok(button('Save backup file'))
}))

test('dialog export: prefers Download backup as primary action when file sharing is unsupported', withJsdom(async ({ root }) => {
  persistLibrary({ songs: [current], setlists: [] })
  const { env, calls } = fakeEnv({ canShare: false })
  await act(async () => root.render(React.createElement(DeviceBackupCard, {
    isOpen: true, onClose: () => {}, allSongs: [current], setlists: [], onImportAllSongs: () => {}, exportEnv: env,
  })))
  await act(async () => new Promise(r => setTimeout(r, 5)))
  assert.equal(button('Save backup file'), undefined)
  const primaryDownload = document.querySelector('[data-testid="download-backup-button"]')
  assert.ok(primaryDownload)
  assert.ok(primaryDownload.className.includes('bg-app-action'))
  await act(async () => primaryDownload.click())
  assert.equal(calls.downloads.length, 1)
  assert.match(document.body.textContent, /handed to browser downloads/)
}))

test('#676 dialog export: NotAllowedError with active activation downloads immediately, switches to Download primary, and remembers across remount', withJsdom(async ({ root }) => {
  persistLibrary({ songs: [current], setlists: [] })
  const { env, calls } = fakeEnv({ shareError: named('NotAllowedError'), isActive: true })
  const props = { isOpen: true, onClose: () => {}, allSongs: [current], setlists: [], onImportAllSongs: () => {}, exportEnv: env }
  await act(async () => root.render(React.createElement(DeviceBackupCard, props)))
  await act(async () => new Promise(r => setTimeout(r, 5)))

  await act(async () => button('Save backup file').click())
  assert.equal(calls.share, 1)
  assert.equal(calls.downloads.length, 1)
  assert.equal(button('Open share sheet'), undefined, 'must not loop on dead Open share sheet')
  assert.equal(button('Save backup file'), undefined, 'share button hidden after permanent denial')
  assert.ok(document.querySelector('[data-testid="download-backup-button"]'), 'Download backup promoted to primary')
  assert.match(document.body.textContent, /This browser does not allow sharing backup files \(NotAllowedError\)/)
  assert.match(document.body.textContent, /handed to browser downloads/)
  assert.equal(localStorage.getItem(ex.BACKUP_SHARE_DENIED_KEY), '1')

  // Remounting reads the persisted denial and offers Download backup as primary immediately.
  await act(async () => root.unmount())
  const container = document.getElementById('root')
  const { createRoot } = require('react-dom/client')
  const root2 = createRoot(container)
  await act(async () => root2.render(React.createElement(DeviceBackupCard, props)))
  await act(async () => new Promise(r => setTimeout(r, 5)))
  assert.equal(button('Save backup file'), undefined)
  assert.ok(document.querySelector('[data-testid="download-backup-button"]'))
  await act(async () => root2.unmount())
}))

test('#676 dialog export: InvalidStateError falls back to download with visible feedback', withJsdom(async ({ root }) => {
  persistLibrary({ songs: [current], setlists: [] })
  const { env, calls } = fakeEnv({ shareError: named('InvalidStateError'), isActive: true })
  await act(async () => root.render(React.createElement(DeviceBackupCard, {
    isOpen: true, onClose: () => {}, allSongs: [current], setlists: [], onImportAllSongs: () => {}, exportEnv: env,
  })))
  await act(async () => new Promise(r => setTimeout(r, 5)))
  await act(async () => button('Save backup file').click())
  assert.equal(calls.share, 1)
  assert.equal(calls.downloads.length, 1)
  assert.match(document.body.textContent, /The share sheet failed \(InvalidStateError\), so Backup file verified/)
  assert.match(document.body.textContent, /handed to browser downloads/)
  assert.equal(localStorage.getItem(ex.BACKUP_SHARE_DENIED_KEY), null)
}))

test('#676 dialog export: storage-unavailable denial still downloads and switches primary button in session', withJsdom(async ({ root }) => {
  persistLibrary({ songs: [current], setlists: [] })
  const brokenStorage = {
    getItem() { throw new Error('storage blocked') },
    setItem() { throw new Error('storage blocked') },
  }
  const { env, calls } = fakeEnv({ shareError: named('NotAllowedError'), isActive: true, storage: brokenStorage })
  await act(async () => root.render(React.createElement(DeviceBackupCard, {
    isOpen: true, onClose: () => {}, allSongs: [current], setlists: [], onImportAllSongs: () => {}, exportEnv: env,
  })))
  await act(async () => new Promise(r => setTimeout(r, 5)))
  await act(async () => button('Save backup file').click())
  assert.equal(calls.share, 1)
  assert.equal(calls.downloads.length, 1)
  assert.ok(document.querySelector('[data-testid="download-backup-button"]'))
  assert.match(document.body.textContent, /This browser does not allow sharing backup files \(NotAllowedError\)/)
}))

test('#453 S1 dialog: a malformed appearance key no longer blocks the backup; the skipped key is named', withJsdom(async ({ root }) => {
  persistLibrary({ songs: [current], setlists: [] })
  damagedSettingsStorage(localStorage)
  const { env, calls } = fakeEnv({ canShare: false })
  await act(async () => root.render(React.createElement(DeviceBackupCard, {
    isOpen: true, onClose: () => {}, allSongs: [current], setlists: [], onImportAllSongs: () => {}, exportEnv: env,
  })))
  await act(async () => new Promise(r => setTimeout(r, 5)))
  await act(async () => button('Download backup').click())
  const text = document.body.textContent
  assert.doesNotMatch(text, /Backup not created/)
  assert.equal(calls.downloads.length, 1)
  assert.match(text, /Backup file verified \(1 songs, 0 setlists, 0 in trash/)
  assert.match(text, /Not in this backup: 2 settings stored on this device could not be read \(gtar_custom_theme_colors, gtar_stage_font_size\)/)
}))

test('#453 S2: a partial settings restore announces the change so the running app reloads its settings', withJsdom(async () => {
  const storage = new FailingWrites(5, { failPutBack: true })
  deviceSettings(storage)
  storage.armed = true
  let events = 0
  const listener = () => { events++ }
  window.addEventListener(bs.SETTINGS_CHANGED, listener)
  try {
    await assert.rejects(() => bs.restoreBackupSettingsV2(backedUpSettings(), ALL_SETTINGS, storage), error => error.state === 'partial')
    assert.equal(events, 1)
    // A verified rollback leaves storage as it was: no event.
    const clean = new FailingWrites(5); deviceSettings(clean); clean.armed = true
    await assert.rejects(() => bs.restoreBackupSettingsV2(backedUpSettings(), ALL_SETTINGS, clean), error => error.state === 'rolled-back')
    assert.equal(events, 1)
  } finally { window.removeEventListener(bs.SETTINGS_CHANGED, listener) }
}))

test('#453 S3: beforeWrite runs under the lock before put-back and discard change anything', async () => {
  const make = async () => {
    const storage = new FailingWrites(5, { failPutBack: true }); deviceSettings(storage); storage.armed = true
    await assert.rejects(() => bs.restoreBackupSettingsV2(backedUpSettings(), ALL_SETTINGS, storage), error => error.state === 'partial')
    storage.armed = false
    return storage
  }
  const refuse = () => { throw new Error('caller changed') }
  for (const run of [
    (storage, raw, beforeWrite) => bs.restorePreviousSettings(storage, { expectedRaw: raw, beforeWrite }),
    (storage, raw, beforeWrite) => bs.discardSettingsRecovery(raw, storage, { beforeWrite }),
  ]) {
    const storage = await make()
    const raw = storage.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY), before = [...storage.map]
    await assert.rejects(() => run(storage, raw, refuse), /caller changed/)
    assert.deepEqual([...storage.map], before, 'nothing changed when the recheck refuses')
    let called = 0
    await run(storage, raw, () => { called++; assert.deepEqual([...storage.map], before, 'runs before the first mutation') })
    assert.equal(called, 1)
    assert.equal(storage.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY), null)
  }
})

test('menu export (download) is verified and recorded; Cloud V1 library keys are not touched', async () => {
  const storage = new MemoryStorage()
  global.localStorage = storage
  persistLibrary({ songs: [current], setlists: [] }, storage)
  const before = storage.getItem(LIBRARY_KEY)
  global.window = { document: undefined }
  global.document = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } }
  const urls = { createObjectURL: () => 'blob:x', revokeObjectURL() {} }
  const priorUrl = global.URL
  global.URL = Object.assign(function () {}, priorUrl, urls)
  try {
    const name = jb.exportAllDataJson([current], [])
    assert.match(name, /^gtar-(dev|prod)-backup-\d{8}-\d{6}\.json$/)
    assert.equal(status.readBackupStatus(storage).delivery, 'download')
    assert.equal(storage.getItem(LIBRARY_KEY), before)
  } finally { global.URL = priorUrl; delete global.window; delete global.document }
})

// #257 audit remediation: F2 settings rollback, F3 stale prepared export, F4 manifest validation, F1 through the dialog.
const ALL_SETTINGS = { appearance: true, preferences: true }
/** Storage that fails the nth settings write (the previous-settings snapshot write does not count). */
class FailingWrites extends MemoryStorage {
  constructor(failAt, { failPutBack = false, failSnapshot = false } = {}) { super(); this.failAt = failAt; this.writes = 0; this.failPutBack = failPutBack; this.failSnapshot = failSnapshot; this.armed = false }
  setItem(k, v) {
    if (this.armed && k === bs.SETTINGS_RESTORE_SNAPSHOT_KEY) { if (this.failSnapshot) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); return super.setItem(k, v) }
    if (this.armed) {
      this.writes++
      if (this.writes === this.failAt) throw Object.assign(new Error('Storage full'), { name: 'QuotaExceededError' })
      if (this.failPutBack && this.writes > this.failAt) throw new Error('still broken')
    }
    super.setItem(k, v)
  }
  removeItem(k) { if (this.armed && this.failPutBack && this.writes >= this.failAt) throw new Error('still broken'); super.removeItem(k) }
}
function backedUpSettings() {
  const { storage } = fullSettingsStorage()
  return bs.readBackupSettingsV2(storage)
}
function deviceSettings(storage) {
  // A different, partly empty device: some keys absent, some with other values.
  storage.setItem(bs.SETTINGS_KEYS.themeMode, 'oled-black'); storage.setItem('gtar_stage_font_weight', 'medium'); storage.setItem('gtar_songbook_sort', 'date')
  storage.setItem('gtar_auth_session', 'SECRET-auth-token')
  return new Map(storage.map)
}

test('F2: a failed settings write at the start, middle or end is rolled back and read back', async () => {
  const settings = backedUpSettings()
  const total = bs.backupSettingsStorageKeys().length
  for (const [label, choice, count] of [['all', ALL_SETTINGS, total], ['appearance', { appearance: true, preferences: false }, 13], ['preferences', { appearance: false, preferences: true }, 6]]) {
    for (const failAt of [1, Math.ceil(count / 2), count]) {
      const storage = new FailingWrites(failAt)
      const before = deviceSettings(storage)
      storage.armed = true
      await assert.rejects(() => bs.restoreBackupSettingsV2(settings, choice, storage), error => {
        assert.equal(error.state, 'rolled-back', `${label} @${failAt}`)
        assert.match(error.message, /every setting was put back and verified/)
        assert.ok(error.failedKey)
        return true
      })
      const after = new Map(storage.map); after.delete(bs.SETTINGS_RESTORE_SNAPSHOT_KEY)
      assert.deepEqual([...after].sort(), [...before].sort(), `${label} @${failAt}: device settings identical after rollback`)
    }
  }
})

test('F2: when putting settings back also fails, the verified snapshot restores the previous settings', async () => {
  const settings = backedUpSettings()
  const storage = new FailingWrites(5, { failPutBack: true })
  const before = deviceSettings(storage)
  storage.armed = true
  let failure
  await assert.rejects(() => bs.restoreBackupSettingsV2(settings, ALL_SETTINGS, storage), error => { failure = error; return true })
  assert.equal(failure.state, 'partial')
  assert.ok(failure.unresolvedKeys.length > 0)
  assert.match(failure.message, /could not be put back/)
  const snapshot = bs.readSettingsRestoreSnapshot(storage)
  assert.equal(snapshot.values[bs.SETTINGS_KEYS.themeMode], 'oled-black')
  assert.equal(snapshot.values[bs.SETTINGS_KEYS.customThemeColors], null)
  // Storage recovers; the snapshot puts everything back exactly.
  storage.armed = false
  assert.deepEqual(await bs.restorePreviousSettings(storage, { expectedRaw: storage.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY) }), { unresolved: [], cleared: true })
  const after = new Map(storage.map); after.delete(bs.SETTINGS_RESTORE_SNAPSHOT_KEY)
  assert.deepEqual([...after].sort(), [...before].sort())
})

test('F2: if the previous-settings snapshot cannot be saved, no setting is written', async () => {
  const storage = new FailingWrites(99, { failSnapshot: true })
  const before = deviceSettings(storage)
  storage.armed = true
  await assert.rejects(() => bs.restoreBackupSettingsV2(backedUpSettings(), ALL_SETTINGS, storage), error => error.state === 'snapshot' && /no setting was changed/.test(error.message))
  assert.equal(storage.writes, 0)
  assert.deepEqual([...storage.map], [...before])
  // A snapshot never lists keys outside the backup allowlist (device/session state stays out).
  const kept = new FailingWrites(3, { failPutBack: true }); deviceSettings(kept); kept.armed = true
  await assert.rejects(() => bs.restoreBackupSettingsV2(backedUpSettings(), ALL_SETTINGS, kept), error => error.state === 'partial')
  const snap = bs.readSettingsRestoreSnapshot(kept)
  assert.equal('gtar_auth_session' in snap.values, false)
  assert.deepEqual(snap.keys, [...bs.backupSettingsStorageKeys()].sort())
})

for (const mode of ['replace', 'merge']) {
  test(`F2 dialog (${mode}): settings failure after a verified library save is rolled back and reported precisely`, withJsdom(async ({ dom, root }) => {
    fullSettingsStorage(localStorage)
    const payload = JSON.parse(jb.buildVerifiedBackup([incoming], []).json)
    localStorage.clear()
    persistLibrary({ songs: [current], setlists: [] })
    localStorage.setItem(bs.SETTINGS_KEYS.themeMode, 'oled-black')
    const before = new Map(Object.entries({ ...localStorage }))
    const realSet = dom.window.Storage.prototype.setItem
    let settingsWrites = 0
    dom.window.Storage.prototype.setItem = function (k, v) {
      if (bs.backupSettingsStorageKeys().includes(k) && ++settingsWrites === 3) throw new dom.window.DOMException('Storage full', 'QuotaExceededError')
      return realSet.call(this, k, v)
    }
    try {
      await act(async () => root.render(React.createElement(DeviceBackupCard, {
        isOpen: true, onClose: () => assert.fail('closed'), allSongs: [current], setlists: [], onImportAllSongs: () => {},
        onFullRestore: (songs, setlists) => persistLibrary({ songs, setlists }, localStorage, { force: true }), onSmartMerge: appMerge(),
      })))
      await pick(dom, mode, payload)
      if (mode === 'replace') await act(async () => button('Confirm replace').click())
    } finally { dom.window.Storage.prototype.setItem = realSet }
    const text = document.body.textContent
    assert.match(text, /Library restored: 1 songs, 0 setlists \(verified after saving\), but settings were not restored: saving .* failed .*every setting was put back and verified\. This device's previous settings are unchanged\./)
    assert.doesNotMatch(text, /Backup restored:/)
    for (const key of bs.backupSettingsStorageKeys()) assert.equal(localStorage.getItem(key), before.get(key) ?? null, key)
  }))
}

test('F2 dialog: unresolved partial settings state offers "Put back previous settings"', withJsdom(async ({ dom, root }) => {
  fullSettingsStorage(localStorage)
  const payload = JSON.parse(jb.buildVerifiedBackup([incoming], []).json)
  localStorage.clear()
  persistLibrary({ songs: [current], setlists: [] })
  localStorage.setItem(bs.SETTINGS_KEYS.themeMode, 'oled-black')
  const proto = dom.window.Storage.prototype
  const realSet = proto.setItem, realRemove = proto.removeItem
  let broken = false, writes = 0
  proto.setItem = function (k, v) {
    if (bs.backupSettingsStorageKeys().includes(k)) { writes++; if (writes === 4) broken = true; if (broken) throw new Error('disk error') }
    return realSet.call(this, k, v)
  }
  proto.removeItem = function (k) { if (broken && bs.backupSettingsStorageKeys().includes(k)) throw new Error('disk error'); return realRemove.call(this, k) }
  try {
    await act(async () => root.render(React.createElement(DeviceBackupCard, {
      isOpen: true, onClose: () => {}, allSongs: [current], setlists: [], onImportAllSongs: () => {},
      onFullRestore: (songs, setlists) => persistLibrary({ songs, setlists }, localStorage, { force: true }),
    })))
    await pick(dom, 'replace', payload)
    await act(async () => button('Confirm replace').click())
    assert.match(document.body.textContent, /Partial restore: library saved, but settings restoration failed .*could not be put back.*kept in a verified snapshot/)
    broken = false
  } finally { proto.setItem = realSet; proto.removeItem = realRemove }
  await act(async () => button('Put back previous settings').click())
  assert.match(document.body.textContent, /Previous settings put back and verified/)
  assert.equal(localStorage.getItem(bs.SETTINGS_KEYS.themeMode), 'oled-black')
  for (const key of bs.backupSettingsStorageKeys().filter(k => k !== bs.SETTINGS_KEYS.themeMode)) assert.equal(localStorage.getItem(key), null, key)
}))

for (const [label, mutate] of [
  ['key', lib => { lib.songs[0].key = 'D' }], ['tags', lib => { delete lib.songs[0].tags }], ['transpose', lib => { lib.songs[0].transposeOffset = 3 }],
  ['setlist name', lib => { lib.setlists[0].name = 'X' }], ['membership', lib => { lib.setlists[0].songs = [] }], ['content', lib => { lib.songs[0].rawContent += '!' }],
]) {
  for (const mode of ['replace', 'merge']) {
    test(`F1 dialog (${mode}): a handler that saves a different ${label} is never reported as verified`, withJsdom(async ({ dom, root }) => {
      const song = { ...incoming, key: 'C', tags: 'worship', transposeOffset: 1 }
      const payload = JSON.parse(jb.buildVerifiedBackup([song], [{ id: 'set', name: 'Set', songs: [{ id: song.id, title: song.title, artist: '' }] }]).json)
      localStorage.clear()
      persistLibrary({ songs: [current], setlists: [] })
      localStorage.setItem(bs.SETTINGS_KEYS.themeMode, 'oled-black')
      const faulty = (songs, setlists) => {
        const lib = JSON.parse(JSON.stringify(mode === 'merge' ? { songs: [current, ...songs], setlists } : { songs, setlists }))
        mutate({ songs: lib.songs.filter(s => s.id === song.id), setlists: lib.setlists })
        persistLibrary(lib, localStorage, { force: true })
      }
      await act(async () => root.render(React.createElement(DeviceBackupCard, {
        isOpen: true, onClose: () => assert.fail('closed'), allSongs: [current], setlists: [], onImportAllSongs: () => {}, onFullRestore: faulty, onSmartMerge: faulty,
      })))
      await pick(dom, mode, payload)
      if (mode === 'replace') await act(async () => button('Confirm replace').click())
      assert.match(document.body.textContent, /Restore could not be verified: (song|setlist) /)
      assert.doesNotMatch(document.body.textContent, /verified after saving|Backup restored:/)
      assert.equal(localStorage.getItem(bs.SETTINGS_KEYS.themeMode), 'oled-black', 'settings untouched')
      assert.equal(JSON.parse(localStorage.getItem(jb.RESTORE_SNAPSHOT_KEY)).library.songs[0].id, 'cur', 'recovery state kept')
    }))
  }
}

test('F3: a prepared file is not reused after the library or settings change; reopening starts fresh', withJsdom(async ({ root }) => {
  persistLibrary({ songs: [current], setlists: [] })
  const files = []
  const { env, calls } = fakeEnv({ shareError: n => n === 1 ? named('NotAllowedError') : null })
  env.makeFile = (json, name) => { files.push(json); return { name, size: json.length } }
  const props = songs => ({ isOpen: true, onClose: () => {}, allSongs: songs, setlists: [], onImportAllSongs: () => {}, exportEnv: env })
  await act(async () => root.render(React.createElement(DeviceBackupCard, props([current]))))
  await act(async () => new Promise(r => setTimeout(r, 5)))
  await act(async () => button('Save backup file').click())
  assert.ok(button('Open share sheet'))
  // Library edited while the old file waits for a tap.
  const edited = { ...current, rawContent: '[G]edited after prepare' }
  await act(async () => root.render(React.createElement(DeviceBackupCard, props([edited]))))
  await act(async () => button('Open share sheet').click())
  assert.equal(calls.share, 2)
  const shared = files[files.length - 1]
  assert.ok(shared.includes('edited after prepare'), 'the shared bytes are the current library')
  const saved = status.readBackupStatus()
  assert.equal(saved.fingerprint, jb.libraryFingerprint([edited], []))
  assert.doesNotMatch(document.body.textContent, /newer edits are not in it/)
  // Settings change alone also invalidates a prepared file.
  calls.share = 0
  const env2 = fakeEnv({ shareError: n => n === 1 ? named('NotAllowedError') : null })
  const files2 = []; env2.env.makeFile = (json, name) => { files2.push(json); return { name, size: json.length } }
  await act(async () => root.render(React.createElement(DeviceBackupCard, { ...props([edited]), exportEnv: env2.env })))
  await act(async () => button('Save backup file').click())
  localStorage.setItem('gtar_songbook_sort', 'artist')
  await act(async () => button('Open share sheet').click())
  assert.ok(files2[files2.length - 1].includes('"songbookSort": "artist"'))
  // Closing and reopening drops a waiting file.
  const env3 = fakeEnv({ shareError: named('NotAllowedError') })
  await act(async () => root.render(React.createElement(DeviceBackupCard, { ...props([edited]), exportEnv: env3.env })))
  await act(async () => button('Save backup file').click())
  assert.ok(button('Open share sheet'))
  const edited2 = { ...edited, rawContent: '[G]second edit' }
  await act(async () => root.render(React.createElement(DeviceBackupCard, { ...props([edited2]), exportEnv: env3.env })))
  await act(async () => button('Open share sheet').click())
  assert.match(document.body.textContent, /changed after the earlier file was prepared, so a new backup was created and verified/)
  await act(async () => root.render(React.createElement(DeviceBackupCard, { ...props([edited]), isOpen: false })))
  await act(async () => root.render(React.createElement(DeviceBackupCard, { ...props([edited]), exportEnv: env3.env })))
  await act(async () => new Promise(r => setTimeout(r, 5)))
  assert.ok(button('Save backup file'), 'a new opening does not offer the old prepared file')
}))

test('F4: declared counts or fingerprint that do not match the content are rejected; files without them still import', async () => {
  global.localStorage = new MemoryStorage()
  const songs = [{ id: 'a', title: 'A', rawContent: 'x' }, { id: 'b', title: 'B', rawContent: 'y', isDeleted: true }]
  const setlists = [{ id: 's', name: 'S', songs: [{ id: 'a', title: 'A' }] }]
  const good = JSON.parse(jb.buildVerifiedBackup(songs, setlists).json)
  assert.equal(jb.parseBackupJson(JSON.stringify(good)).isValid, true)
  const cases = [
    ['songCount', { ...good, songCount: 2 }, /songCount: file declares 2 but contains 1/],
    ['trashCount', { ...good, trashCount: 0 }, /trashCount: file declares 0 but contains 1/],
    ['setlistCount', { ...good, setlistCount: 999 }, /setlistCount: file declares 999 but contains 1/],
    ['fingerprint', { ...good, contentFingerprint: 'c53:00000000000000' }, /contentFingerprint: songs or setlists do not match/],
    ['fingerprint format', { ...good, contentFingerprint: 'sha1:abc' }, /contentFingerprint: invalid format/],
    ['song edited, manifest kept', { ...good, songs: [{ ...good.songs[0], rawContent: 'edited' }, good.songs[1]] }, /contentFingerprint/],
    ['song removed', { ...good, songs: [good.songs[0]] }, /trashCount: file declares 1 but contains 0/],
    ['v1 with counts off', { ...good, schemaVersion: 1, settings: undefined, contentFingerprint: undefined, songCount: 5 }, /songCount: file declares 5/],
    ['fingerprint in v1', { ...good, schemaVersion: 1, settings: undefined, contentFingerprint: good.contentFingerprint }, /only schema v2 backups carry a content fingerprint/],
  ]
  for (const [label, payload, pattern] of cases) {
    const parsed = jb.parseBackupJson(JSON.stringify(payload))
    assert.equal(parsed.isValid, false, label)
    assert.match(parsed.error, pattern, label)
    assert.deepEqual(parsed.songs, [], label)
  }
  // Legitimate older files: v1 with correct counts, and files with no manifest at all.
  const v1 = { app: 'GTAR', schemaVersion: 1, exportType: 'FULL_BACKUP', songCount: 1, setlistCount: 1, trashCount: 1, songs, setlists }
  assert.equal(jb.parseBackupJson(JSON.stringify(v1)).isValid, true)
  assert.equal(jb.parseBackupJson(JSON.stringify({ songs, setlists })).isValid, true)
  assert.equal(jb.parseBackupJson(JSON.stringify(songs)).isValid, true)
})

test('F4 dialog: a backup with an inconsistent manifest changes nothing', withJsdom(async ({ dom, root }) => {
  global.localStorage = localStorage
  const payload = JSON.parse(jb.buildVerifiedBackup([incoming], []).json)
  payload.songCount = 3
  localStorage.clear()
  persistLibrary({ songs: [current], setlists: [] })
  localStorage.setItem(bs.SETTINGS_KEYS.themeMode, 'oled-black')
  const before = JSON.stringify({ ...localStorage })
  for (const label of ['replace', 'merge']) {
    await act(async () => root.render(React.createElement(DeviceBackupCard, {
      isOpen: true, onClose: () => {}, allSongs: [current], setlists: [], onImportAllSongs: () => assert.fail('import'),
      onFullRestore: () => assert.fail('replaced'), onSmartMerge: () => assert.fail('merged'),
    })))
    await pick(dom, label, payload)
    assert.match(document.body.textContent, /songCount: file declares 3 but contains 1/)
    assert.equal(JSON.stringify({ ...localStorage }), before, `${label}: zero library/settings/snapshot change`)
  }
}))

// #257 round 2: snapshot integrity, durable recovery UI, reactive changed-since-backup warning.
async function pendingSnapshotStorage() {
  const storage = new FailingWrites(4, { failPutBack: true })
  deviceSettings(storage)
  storage.armed = true
  await assert.rejects(() => bs.restoreBackupSettingsV2(backedUpSettings(), ALL_SETTINGS, storage), error => error.state === 'partial')
  storage.armed = false
  return storage
}

test('R1: truncated, emptied, edited or inconsistent snapshots are rejected before any settings change', async () => {
  const good = JSON.parse((await pendingSnapshotStorage()).getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY))
  const raw = JSON.stringify(good)
  const variants = {
    truncated: raw.slice(0, raw.length - 40),
    empty: '',
    'empty object': '{}',
    'empty values': JSON.stringify({ ...good, values: {} }),
    'empty inventory': JSON.stringify({ ...good, keys: [], values: {} }),
    'value missing': JSON.stringify({ ...good, values: Object.fromEntries(Object.entries(good.values).slice(1)) }),
    'inventory shortened with matching values': JSON.stringify({ ...good, keys: good.keys.slice(1), values: Object.fromEntries(Object.entries(good.values).slice(1)) }),
    'value edited': JSON.stringify({ ...good, values: { ...good.values, [bs.SETTINGS_KEYS.themeMode]: 'paper-light' } }),
    'foreign key': JSON.stringify({ ...good, keys: [...good.keys, 'gtar_auth_session'].sort(), values: { ...good.values, gtar_auth_session: 'x' } }),
    'old v1 format': JSON.stringify({ v: 1, at: good.at, values: good.values }),
    'wrong value type': JSON.stringify({ ...good, values: { ...good.values, [good.keys[0]]: 7 } }),
  }
  for (const [label, text] of Object.entries(variants)) {
    const storage = new MemoryStorage()
    deviceSettings(storage)
    storage.setItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY, text)
    const before = [...storage.map]
    const recovery = bs.inspectSettingsRecovery(storage)
    assert.equal(recovery.state, 'invalid', label)
    assert.equal(bs.readSettingsRestoreSnapshot(storage), null, label)
    await assert.rejects(() => bs.restorePreviousSettings(storage, { expectedRaw: storage.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY) }), /not usable/, label)
    await assert.rejects(() => bs.restoreBackupSettingsV2(backedUpSettings(), ALL_SETTINGS, storage), e => e.state === 'blocked', label)
    assert.deepEqual([...storage.map], before, `${label}: nothing changed`)
  }
})

test('R1: an unfinished snapshot is never overwritten; retries keep the original values until a verified put-back', async () => {
  const storage = await pendingSnapshotStorage()
  const original = storage.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY)
  const theme = bs.readSettingsRestoreSnapshot(storage).values[bs.SETTINGS_KEYS.themeMode]
  assert.equal(theme, 'oled-black')
  for (let i = 0; i < 3; i++) {
    await assert.rejects(() => bs.restoreBackupSettingsV2(backedUpSettings(), ALL_SETTINGS, storage), e => e.state === 'blocked' && /did not finish/.test(e.message))
    assert.equal(storage.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY), original, `retry ${i}: snapshot unchanged`)
  }
  // A put-back that fails part-way leaves the snapshot byte-identical for the next attempt.
  class FlakyPutBack extends MemoryStorage { constructor(map) { super(); this.map = map; this.fail = true }
    setItem(k, v) { if (this.fail && k === bs.SETTINGS_KEYS.themeMode) throw new Error('disk'); super.setItem(k, v) } }
  const flaky = new FlakyPutBack(storage.map)
  const first = await bs.restorePreviousSettings(flaky, { expectedRaw: flaky.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY) })
  assert.deepEqual(first, { unresolved: [bs.SETTINGS_KEYS.themeMode], cleared: false })
  assert.equal(flaky.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY), original)
  flaky.fail = false
  assert.deepEqual(await bs.restorePreviousSettings(flaky, { expectedRaw: flaky.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY) }), { unresolved: [], cleared: true })
  assert.equal(flaky.getItem(bs.SETTINGS_KEYS.themeMode), 'oled-black')
  assert.equal(flaky.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY), null)
  // Now a new restore may start, and finishes clean.
  await bs.restoreBackupSettingsV2(backedUpSettings(), ALL_SETTINGS, flaky)
  assert.equal(flaky.getItem(bs.SETTINGS_KEYS.themeMode), 'azure-stage')
  assert.equal(bs.inspectSettingsRecovery(flaky).state, 'none')
})

test('R1: a crash after the snapshot (process killed mid-restore) is detected as unfinished', async () => {
  const storage = new MemoryStorage(); deviceSettings(storage)
  const previous = Object.fromEntries(bs.backupSettingsStorageKeys().map(k => [k, storage.getItem(k)]))
  storage.setItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY, JSON.stringify(bs.makeSettingsRestoreSnapshot(previous)))
  storage.setItem(bs.SETTINGS_KEYS.themeMode, 'azure-stage') // first write landed, then the tab died
  assert.equal(bs.inspectSettingsRecovery(storage).state, 'pending')
  assert.deepEqual(await bs.restorePreviousSettings(storage, { expectedRaw: storage.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY) }), { unresolved: [], cleared: true })
  assert.equal(storage.getItem(bs.SETTINGS_KEYS.themeMode), 'oled-black')
})

test('R2 dialog: unfinished settings restore is shown on mount and put back without another import', withJsdom(async ({ root }) => {
  const source = await pendingSnapshotStorage()
  for (const [k, v] of source.map) localStorage.setItem(k, v)
  const changedTheme = localStorage.getItem(bs.SETTINGS_KEYS.themeMode)
  assert.notEqual(changedTheme, 'oled-black')
  const render = open => act(async () => root.render(React.createElement(DeviceBackupCard, {
    isOpen: open, onClose: () => {}, allSongs: [], setlists: [], onImportAllSongs: () => {},
  })))
  await render(true)
  await act(async () => new Promise(r => setTimeout(r, 5)))
  assert.match(document.querySelector('[data-testid="settings-recovery"]').textContent, /An earlier settings restore did not finish/)
  // Survives close/reopen (remount of the content).
  await render(false); await render(true)
  await act(async () => new Promise(r => setTimeout(r, 5)))
  await act(async () => button('Put back previous settings').click())
  assert.match(document.body.textContent, /Previous settings put back and verified/)
  assert.equal(localStorage.getItem(bs.SETTINGS_KEYS.themeMode), 'oled-black')
  assert.equal(localStorage.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY), null)
  assert.equal(document.querySelector('[data-testid="settings-recovery"]'), null)
  assert.equal(localStorage.getItem('gtar_auth_session'), 'SECRET-auth-token')
}))

test('R2 dialog: damaged recovery data stays unresolved until explicitly discarded; never applied', withJsdom(async ({ root }) => {
  deviceSettings(localStorage)
  localStorage.setItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY, '{"v":2,"at":"2026-10-27T00:00:00Z","keys":["gtar_theme_store"],"values":{}')
  const before = JSON.stringify({ ...localStorage })
  await act(async () => root.render(React.createElement(DeviceBackupCard, { isOpen: true, onClose: () => {}, allSongs: [], setlists: [], onImportAllSongs: () => {} })))
  await act(async () => new Promise(r => setTimeout(r, 5)))
  const banner = () => document.querySelector('[data-testid="settings-recovery"]')
  assert.match(banner().textContent, /cannot be used: not valid JSON/)
  assert.equal(button('Put back previous settings'), undefined, 'no false recovery action')
  assert.equal(JSON.stringify({ ...localStorage }), before)
  await act(async () => button('Discard damaged recovery data').click())
  assert.equal(JSON.stringify({ ...localStorage }), before, 'first click only asks for confirmation')
  await act(async () => button('Confirm discard').click())
  assert.equal(localStorage.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY), null)
  assert.equal(localStorage.getItem(bs.SETTINGS_KEYS.themeMode), 'oled-black', 'no setting changed')
  assert.equal(banner(), null)
}))

test('R2 dialog: a restore carrying settings is refused while recovery is unfinished; backup without settings still works (#436)', withJsdom(async ({ dom, root }) => {
  const source = await pendingSnapshotStorage()
  for (const [k, v] of source.map) localStorage.setItem(k, v)
  const snapshot = localStorage.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY)
  persistLibrary({ songs: [current], setlists: [] })
  const payload = JSON.parse(jb.buildVerifiedBackup([incoming], []).json)
  let calls = 0
  const save = (songs, setlists) => { calls++; persistLibrary({ songs, setlists }, localStorage, { force: true }) }
  await act(async () => root.render(React.createElement(DeviceBackupCard, {
    isOpen: true, onClose: () => {}, allSongs: [current], setlists: [], onImportAllSongs: () => {}, onFullRestore: save, onSmartMerge: appMerge(),
  })))
  await pick(dom, 'replace', payload)
  await act(async () => button('Confirm replace').click())
  assert.match(document.body.textContent, /Restore not started: an earlier settings restore did not finish/)
  assert.equal(calls, 0)
  assert.equal(readPersistedLibrary().songs[0].id, 'cur')
  assert.equal(localStorage.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY), snapshot)
  // Backup without settings does not touch settings, so it does not conflict with recovery
  const libraryOnlyPayload = { ...payload, settings: { appearance: {}, preferences: {} } }
  await pick(dom, 'replace', libraryOnlyPayload)
  await act(async () => button('Confirm replace').click())
  assert.match(document.body.textContent, /Backup restored: 1 songs/)
  assert.equal(localStorage.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY), snapshot, 'unfinished recovery evidence untouched')
}))

// #257 round 3: cross-tab exclusivity, same-tab settings freshness, finished-restore copy.
/** A "tab" over a shared localStorage map: optional hook before each write, optional failures. */
class TabStorage {
  constructor(map, { beforeSet, failSetAt, failPutBack = false } = {}) { this.map = map; this.beforeSet = beforeSet; this.failSetAt = failSetAt; this.failPutBack = failPutBack; this.sets = 0; this.broken = false }
  get length() { return this.map.size }
  key(i) { return [...this.map.keys()][i] ?? null }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null }
  setItem(k, v) {
    this.beforeSet?.(k, v)
    if (k !== bs.SETTINGS_RESTORE_SNAPSHOT_KEY && bs.backupSettingsStorageKeys().includes(k)) {
      this.sets++
      if (this.broken && this.failPutBack) throw new Error('disk error (put back)')
      if (this.sets === this.failSetAt) { this.broken = true; throw new Error('disk error') }
    }
    this.map.set(k, String(v))
  }
  removeItem(k) { if (this.broken && this.failPutBack && k !== bs.SETTINGS_RESTORE_SNAPSHOT_KEY) throw new Error('disk error (put back)'); this.map.delete(k) }
}
const callAsync = fn => { try { return Promise.resolve(fn()) } catch (error) { return Promise.reject(error) } }
const SORT = 'gtar_songbook_sort'
const prefsSort = { appearance: {}, preferences: { songbookSort: 'artist', songbookFilterMetadata: 'NEEDS_METADATA' } }

test('P1 interleaving restore/restore: a paused tab can never overwrite or delete another tab\'s recovery copy', async () => {
  const locks = new FakeLockManager()
  const map = new Map([[SORT, 'date']])
  let tabB
  // Tab B: preferences restore; first write lands (sort=artist), second fails, put-back fails → keeps its copy.
  const storageB = new TabStorage(map, { failSetAt: 2, failPutBack: true })
  // Tab A: appearance restore that is interrupted right at its first storage write, while B runs completely.
  const storageA = new TabStorage(map, { beforeSet: () => { if (!tabB) tabB = callAsync(() => bs.restoreBackupSettingsV2(prefsSort, ALL_SETTINGS, storageB, { locks })) } })
  const resultA = await callAsync(() => bs.restoreBackupSettingsV2(backedUpSettings(), { appearance: true, preferences: false }, storageA, { locks })).then(v => ({ ok: v }), e => ({ error: e }))
  const resultB = await tabB.then(v => ({ ok: v }), e => ({ error: e }))
  // Invariant first: the original sort is either still in place or recoverable from a valid copy.
  const copy = bs.readSettingsRestoreSnapshot(new TabStorage(map))
  assert.ok(map.get(SORT) === 'date' || copy?.values[SORT] === 'date', `original sort lost: sort=${map.get(SORT)}, copy=${JSON.stringify(copy?.values)}`)
  assert.ok(resultA.ok, 'tab A completes')
  assert.equal(resultB.error?.state, 'busy', 'tab B is refused while A holds the settings lock')
  assert.equal(map.get(SORT), 'date')
  assert.equal(bs.inspectSettingsRecovery(new TabStorage(map)).state, 'none')
})

test('P1 interleaving restore/put-back: a restore started during another tab\'s put-back is refused; the copy survives until verified', async () => {
  const locks = new FakeLockManager()
  const map = new Map([[SORT, 'date']])
  await assert.rejects(() => bs.restoreBackupSettingsV2(prefsSort, ALL_SETTINGS, new TabStorage(map, { failSetAt: 2, failPutBack: true }), { locks }), e => e.state === 'partial')
  const copyRaw = map.get(bs.SETTINGS_RESTORE_SNAPSHOT_KEY)
  assert.equal(map.get(SORT), 'artist')
  let other
  const putBackTab = new TabStorage(map, { beforeSet: () => { if (!other) other = callAsync(() => bs.restoreBackupSettingsV2(prefsSort, ALL_SETTINGS, new TabStorage(map), { locks })) } })
  const result = await bs.restorePreviousSettings(putBackTab, { locks, expectedRaw: putBackTab.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY) })
  assert.deepEqual(result, { unresolved: [], cleared: true })
  await assert.rejects(other, e => e.state === 'busy')
  assert.equal(map.get(SORT), 'date')
  assert.equal(map.has(bs.SETTINGS_RESTORE_SNAPSHOT_KEY), false)
  assert.ok(copyRaw)
})

test('P1: busy, lock failure, no Web Locks and stale-owner removal never change settings or the copy', async () => {
  const locks = new FakeLockManager()
  const map = new Map([[SORT, 'date']])
  await assert.rejects(() => bs.restoreBackupSettingsV2(prefsSort, ALL_SETTINGS, new TabStorage(map, { failSetAt: 2, failPutBack: true }), { locks }), e => e.state === 'partial')
  const copyRaw = map.get(bs.SETTINGS_RESTORE_SNAPSHOT_KEY)
  const before = JSON.stringify([...map])
  // Another tab mid-operation holds the lock.
  const held = locks.hold(bs.SETTINGS_RESTORE_LOCK); await held.acquired
  await assert.rejects(() => bs.restorePreviousSettings(new TabStorage(map), { locks, expectedRaw: map.get(bs.SETTINGS_RESTORE_SNAPSHOT_KEY) }), e => e.state === 'busy')
  await assert.rejects(() => bs.discardSettingsRecovery(copyRaw, new TabStorage(map), { locks }), e => e.state === 'busy')
  held.release(); await new Promise(r => setTimeout(r, 0))
  // The lock request itself fails.
  locks.failNext = new Error('SecurityError')
  await assert.rejects(() => bs.restorePreviousSettings(new TabStorage(map), { locks, expectedRaw: map.get(bs.SETTINGS_RESTORE_SNAPSHOT_KEY) }), e => e.state === 'unavailable')
  // No Web Locks at all: refused, never unsafely allowed.
  await assert.rejects(() => bs.restoreBackupSettingsV2(backedUpSettings(), ALL_SETTINGS, new TabStorage(new Map()), { locks: null }), e => e.state === 'unavailable')
  // A stale operation holding older bytes cannot delete another owner's copy.
  const foreign = JSON.stringify(bs.makeSettingsRestoreSnapshot({ [SORT]: 'title' }))
  assert.equal(await bs.discardSettingsRecovery(foreign, new TabStorage(map), { locks }), false)
  assert.equal(JSON.stringify([...map]), before, 'settings and copy untouched')
  assert.notEqual(JSON.parse(copyRaw).owner, JSON.parse(foreign).owner)
})

test('P1: an owner interrupted mid-restore releases the lock; its copy is reported unfinished and put back by another tab', async () => {
  const locks = new FakeLockManager()
  const map = new Map([[SORT, 'date'], [bs.SETTINGS_KEYS.themeMode, 'oled-black']])
  // The owner stops after two writes (storage fails, put-back fails) – the lock is released when its callback ends.
  await assert.rejects(() => bs.restoreBackupSettingsV2(backedUpSettings(), ALL_SETTINGS, new TabStorage(map, { failSetAt: 3, failPutBack: true }), { locks }), e => e.state === 'partial')
  assert.equal(locks.held.get(bs.SETTINGS_RESTORE_LOCK), false)
  const tab2 = new TabStorage(map)
  assert.equal(bs.inspectSettingsRecovery(tab2).state, 'pending')
  await assert.rejects(() => bs.restoreBackupSettingsV2(prefsSort, ALL_SETTINGS, tab2, { locks }), e => e.state === 'blocked')
  assert.deepEqual(await bs.restorePreviousSettings(tab2, { locks, expectedRaw: tab2.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY) }), { unresolved: [], cleared: true })
  assert.equal(map.get(SORT), 'date'); assert.equal(map.get(bs.SETTINGS_KEYS.themeMode), 'oled-black')
})

/** Storage whose removal of the recovery copy fails (optionally also re-marking it). */
class StickyCopy extends MemoryStorage {
  constructor({ failMark = false } = {}) { super(); this.sticky = true; this.failMark = failMark }
  removeItem(k) { if (this.sticky && k === bs.SETTINGS_RESTORE_SNAPSHOT_KEY) throw new Error('cannot remove'); super.removeItem(k) }
  setItem(k, v) { if (this.sticky && this.failMark && k === bs.SETTINGS_RESTORE_SNAPSHOT_KEY && super.getItem(k) !== null) throw new Error('cannot rewrite'); super.setItem(k, v) }
}

test('P2: a finished restore whose copy cannot be removed is marked committed, not unfinished; undo and keep are explicit', async () => {
  const storage = new StickyCopy(); deviceSettings(storage)
  const result = await bs.restoreBackupSettingsV2(backedUpSettings(), ALL_SETTINGS, storage)
  assert.equal(result.recoveryCopy, 'kept-committed')
  assert.equal(storage.getItem(bs.SETTINGS_KEYS.themeMode), 'azure-stage')
  const recovery = bs.inspectSettingsRecovery(storage)
  assert.equal(recovery.state, 'committed')
  assert.equal(recovery.snapshot.values[bs.SETTINGS_KEYS.themeMode], 'oled-black')
  // Still evidence: a new settings restore is blocked until the user decides.
  await assert.rejects(() => bs.restoreBackupSettingsV2(backedUpSettings(), ALL_SETTINGS, storage), e => e.state === 'blocked' && /from before the last restore/.test(e.message))
  // Undo with a failing put-back leaves the copy byte-identical.
  const raw = storage.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY)
  const realSet = storage.setItem.bind(storage)
  storage.setItem = (k, v) => { if (k === bs.SETTINGS_KEYS.themeMode) throw new Error('disk'); realSet(k, v) }
  const failed = await bs.restorePreviousSettings(storage, { expectedRaw: storage.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY) })
  assert.ok(failed.unresolved.includes(bs.SETTINGS_KEYS.themeMode)); assert.equal(failed.cleared, false)
  assert.equal(storage.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY), raw)
  storage.setItem = realSet
  // "Keep current settings": removes the copy (storage healthy again), settings unchanged.
  storage.sticky = false
  const current = storage.getItem(bs.SETTINGS_KEYS.customThemeColors)
  assert.equal(await bs.discardSettingsRecovery(raw, storage), true)
  assert.equal(bs.inspectSettingsRecovery(storage).state, 'none')
  assert.equal(storage.getItem(bs.SETTINGS_KEYS.customThemeColors), current)
})

test('P2: when the copy can be neither removed nor re-marked, the result says so (stale) instead of claiming a clean finish', async () => {
  const storage = new StickyCopy({ failMark: true }); deviceSettings(storage)
  const result = await bs.restoreBackupSettingsV2(backedUpSettings(), ALL_SETTINGS, storage)
  assert.equal(result.recoveryCopy, 'stale')
  assert.equal(bs.inspectSettingsRecovery(storage).state, 'pending')
})

test('P2 dialog: committed copy after remount offers Keep current settings / Undo that restore with the consequence stated', withJsdom(async ({ dom, root }) => {
  fullSettingsStorage(localStorage)
  const payload = JSON.parse(jb.buildVerifiedBackup([incoming], []).json)
  localStorage.clear()
  persistLibrary({ songs: [current], setlists: [] })
  localStorage.setItem(bs.SETTINGS_KEYS.themeMode, 'oled-black')
  const proto = dom.window.Storage.prototype
  const realRemove = proto.removeItem
  let sticky = true
  proto.removeItem = function (k) { if (sticky && k === bs.SETTINGS_RESTORE_SNAPSHOT_KEY) throw new Error('cannot remove'); return realRemove.call(this, k) }
  const props = { isOpen: true, onClose: () => {}, allSongs: [current], setlists: [], onImportAllSongs: () => {}, onFullRestore: (songs, setlists) => persistLibrary({ songs, setlists }, localStorage, { force: true }) }
  try {
    await act(async () => root.render(React.createElement(DeviceBackupCard, props)))
    await pick(dom, 'replace', payload)
    await act(async () => button('Confirm replace').click())
    assert.match(document.body.textContent, /Backup restored: 1 songs.*could not be removed; it is kept and marked as finished/)
  } finally { sticky = false; proto.removeItem = realRemove }
  await act(async () => root.render(React.createElement(DeviceBackupCard, { ...props, isOpen: false })))
  await act(async () => root.render(React.createElement(DeviceBackupCard, props)))
  await act(async () => new Promise(r => setTimeout(r, 5)))
  const banner = document.querySelector('[data-testid="settings-recovery"]').textContent
  assert.match(banner, /The last settings restore finished .*Putting it back undoes that restore/)
  assert.doesNotMatch(banner, /did not finish/)
  assert.equal(button('Put back previous settings'), undefined)
  await act(async () => button('Undo that restore').click())
  assert.match(document.body.textContent, /The last settings restore was undone/)
  assert.equal(localStorage.getItem(bs.SETTINGS_KEYS.themeMode), 'oled-black')
  assert.equal(document.querySelector('[data-testid="settings-recovery"]'), null)
}))

// #257 round 4: consent bound to the displayed copy; collision-free settings signature.
test('C1: put-back/undo of a copy that was replaced after it was shown changes nothing (pending and committed)', async () => {
  for (const kind of ['pending', 'committed']) {
    const locks = new FakeLockManager()
    const map = new Map([[SORT, 'date']])
    const shownRaw = JSON.stringify(bs.makeSettingsRestoreSnapshot({ [SORT]: 'title' }))
    // Replacement written by another operation after the user saw `shownRaw`.
    map.set(bs.SETTINGS_RESTORE_SNAPSHOT_KEY, JSON.stringify(bs.makeSettingsRestoreSnapshot({ [SORT]: 'artist' })))
    if (kind === 'committed') {
      // Produce a genuine committed copy through the production path, then use its bytes as the replacement.
      const sticky = new StickyCopy(); sticky.setItem(SORT, 'artist')
      await bs.restoreBackupSettingsV2({ appearance: {}, preferences: { songbookSort: 'title' } }, ALL_SETTINGS, sticky)
      assert.equal(bs.inspectSettingsRecovery(sticky).state, 'committed')
      map.set(bs.SETTINGS_RESTORE_SNAPSHOT_KEY, sticky.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY))
    }
    const before = JSON.stringify([...map])
    await assert.rejects(() => bs.restorePreviousSettings(new TabStorage(map), { locks, expectedRaw: shownRaw }), e => e.state === 'stale' && /changed since it was shown/.test(e.message), kind)
    assert.equal(JSON.stringify([...map]), before, `${kind}: settings and copy untouched`)
    // The copy actually on the device is applied only with its own bytes.
    const currentRaw = map.get(bs.SETTINGS_RESTORE_SNAPSHOT_KEY)
    assert.deepEqual(await bs.restorePreviousSettings(new TabStorage(map), { locks, expectedRaw: currentRaw }), { unresolved: [], cleared: true })
    assert.equal(map.get(SORT), 'artist')
  }
})

test('C1: a committed copy replaced after display is not undone, and a pending copy is not put back', async () => {
  const storage = new StickyCopy(); deviceSettings(storage)
  await bs.restoreBackupSettingsV2(backedUpSettings(), ALL_SETTINGS, storage)
  const shown = storage.getItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY)
  assert.equal(bs.inspectSettingsRecovery(storage).state, 'committed')
  // Another tab replaces the copy (e.g. kept current, then a new restore left its own committed copy).
  storage.sticky = false; storage.removeItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY); storage.sticky = true
  const other = { [bs.SETTINGS_KEYS.themeMode]: 'paper-light' }
  storage.setItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY, JSON.stringify(bs.makeSettingsRestoreSnapshot(other)))
  const before = JSON.stringify([...storage.map])
  await assert.rejects(() => bs.restorePreviousSettings(storage, { expectedRaw: shown }), e => e.state === 'stale')
  assert.equal(JSON.stringify([...storage.map]), before)
  assert.equal(storage.getItem(bs.SETTINGS_KEYS.themeMode), 'azure-stage', 'the finished restore is not undone by a stale click')
})

test('C1 dialog: clicking Put back after the copy was replaced refuses, refreshes to the current copy, changes nothing', withJsdom(async ({ root }) => {
  const source = await pendingSnapshotStorage()
  for (const [k, v] of source.map) localStorage.setItem(k, v)
  await act(async () => root.render(React.createElement(DeviceBackupCard, { isOpen: true, onClose: () => {}, allSongs: [], setlists: [], onImportAllSongs: () => {} })))
  await act(async () => new Promise(r => setTimeout(r, 5)))
  assert.ok(button('Put back previous settings'))
  // Another tab replaces the copy with a different one (no storage event reaches this tab here).
  const replacement = JSON.stringify(bs.makeSettingsRestoreSnapshot({ [SORT]: 'title' }))
  localStorage.setItem(bs.SETTINGS_RESTORE_SNAPSHOT_KEY, replacement)
  const before = JSON.stringify({ ...localStorage })
  await act(async () => button('Put back previous settings').click())
  assert.match(document.body.textContent, /changed since it was shown.*nothing was changed/)
  assert.equal(JSON.stringify({ ...localStorage }), before)
  assert.match(document.querySelector('[data-testid="settings-recovery"]').textContent, /previous settings \(1\)/, 'dialog now shows the current copy')
}))

test('C2: settings signature distinguishes absent, empty, U+0001 and delimiter-like values', () => {
  const sig = values => bs.settingsSignature({ getItem: key => (key in values ? values[key] : null) })
  const k = bs.backupSettingsStorageKeys()
  const cases = [
    {},
    { [k[0]]: '' },
    { [k[0]]: '\u0001' },
    { [k[0]]: '\u0000' },
    { [k[0]]: '\u0001\u0000\u0001' },
    { [k[0]]: 'a\u0000', [k[1]]: 'b' },
    { [k[0]]: 'a', [k[1]]: '\u0000b' },
    { [k[0]]: 'null' },
    { [k[0]]: '"x"' },
  ]
  const sigs = cases.map(sig)
  assert.equal(new Set(sigs).size, cases.length, 'every distinct storage state has a distinct signature')
  assert.equal(sig({ [k[0]]: 'x' }), sig({ [k[0]]: 'x' }))
})
