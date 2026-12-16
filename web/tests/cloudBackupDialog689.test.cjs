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

// A DEV build: the build gate is on, exactly as vite defines it for dev/preview builds.
global.__GTAR_CLOUD_BACKUP_BUILD__ = true

const { JSDOM } = require('jsdom')
const dom = new JSDOM('<div id="root"></div>', { url: 'https://dev.gtar-web.pages.dev/' })
Object.assign(global, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true,
  HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, KeyboardEvent: dom.window.KeyboardEvent,
  requestAnimationFrame: cb => setTimeout(cb, 0), cancelAnimationFrame: id => clearTimeout(id) })
require('./helpers/fakeLocks.cjs').installNavigatorLocks()
const React = require('react')
const { act } = React
const { createRoot } = require('react-dom/client')
const { handleCloudBackup } = require('../workers/cloudBackupWorker.ts')
const { onRequest } = require('../functions/cloudbackup-api/[[path]].ts')
const settings = require('../src/utils/cloudBackupSettings.ts')
const center = require('../src/utils/backupCenter.ts')
const { persistLibrary } = require('../src/utils/syncJournal.ts')
const CloudBackupDialog = require('../src/components/CloudBackupDialog.tsx').default

const objects = new Map()
let clock = 0
const bucket = {
  async put(key, value, options = {}) { objects.set(key, { key, data: value.slice(0), size: value.byteLength, uploaded: new Date(Date.UTC(2026, 11, 3, 1, 0, clock++)), customMetadata: options.customMetadata }) },
  async get(key) { const o = objects.get(key); return o ? { ...o, arrayBuffer: async () => o.data.slice(0) } : null },
  async list({ prefix }) { return { objects: [...objects.values()].filter(o => o.key.startsWith(prefix)), truncated: false } },
  async delete(keys) { for (const k of [].concat(keys)) objects.delete(k) },
}
let bound = true
const requests = []
global.fetch = async (url, init = {}) => {
  requests.push(`${init.method || 'GET'} ${url}`)
  const request = new Request(`https://dev.gtar-web.pages.dev${url}`, { ...init, headers: { ...init.headers, ...(init.method === 'PUT' ? { Origin: 'https://dev.gtar-web.pages.dev' } : {}) } })
  return onRequest({ request, env: bound ? { CLOUDBACKUP_WORKER: { fetch: r => handleCloudBackup(r, {
    CLOUDBACKUP_MODE: 'enabled', CLOUDBACKUP_ORIGIN: 'https://dev.gtar-web.pages.dev', CLOUDBACKUP_BUCKET: bucket,
  }) } } : {} })
}

const settle = async (ms = 30) => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise(r => setTimeout(r, ms)) }) }
const button = text => [...document.querySelectorAll('button')].find(b => b.textContent.includes(text))
const byTestId = id => document.querySelector(`[data-testid="${id}"]`)

async function mount() {
  const root = createRoot(document.getElementById('root'))
  let closed = 0
  await act(async () => { root.render(React.createElement(CloudBackupDialog, { onClose: () => { closed++ } })) })
  await settle()
  return { root, closed: () => closed }
}

test('#689 dialog while off: no request, no cloud code, a Turn on button', async () => {
  localStorage.clear(); requests.length = 0
  const { root } = await mount()
  assert.equal(byTestId('cloud-backup-status').textContent, 'Off')
  assert.ok(byTestId('cloud-backup-turn-on'))
  assert.deepEqual(requests, [])
  await act(async () => root.unmount())
})

test('#689 dialog where the server has no binding: Not set up, nothing else is attempted', async () => {
  localStorage.clear(); requests.length = 0; bound = false
  settings.setCloudBackupEnabled(true)
  const { root } = await mount()
  assert.equal(byTestId('cloud-backup-status').textContent, 'Not set up on this server')
  assert.deepEqual(requests, ['GET /cloudbackup-api/status'])
  assert.equal(byTestId('cloud-backup-create-code'), null)
  bound = true
  await act(async () => root.unmount())
})

test('#689 dialog: create code, Back up now (encrypted, no file), restore hands off to Backup & Restore', async () => {
  localStorage.clear(); requests.length = 0; objects.clear()
  persistLibrary({ songs: [{ id: 'song-1', title: 'Cloud Song', artist: 'A', rawContent: '[G]Secret words', isDeleted: false }], setlists: [] })
  settings.setCloudBackupEnabled(true)
  const created = []
  const origCreate = dom.window.URL.createObjectURL
  dom.window.URL.createObjectURL = (...args) => { created.push(args); return 'blob:x' }
  const { root, closed } = await mount()
  try {
    assert.equal(byTestId('cloud-backup-status').textContent, 'Ready')
    await act(async () => byTestId('cloud-backup-create-code').click())
    await settle()
    const code = byTestId('cloud-backup-new-code').textContent
    assert.match(code, /^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/)
    assert.equal(byTestId('cloud-backup-keep-code').disabled, true, 'must confirm the code was saved')
    await act(async () => document.querySelector('input[type="checkbox"]').click())
    await act(async () => byTestId('cloud-backup-keep-code').click())
    await settle()
    assert.equal(settings.readRecoveryCode(), code)
    assert.ok(byTestId('cloud-backup-empty'))

    await act(async () => byTestId('cloud-backup-now').click())
    await settle()
    assert.match(byTestId('cloud-backup-feedback').textContent, /Backed up to the cloud: 1 songs, 0 setlists, 0 in trash/)
    assert.deepEqual(created, [], 'no file download on the device')
    assert.equal(objects.size, 2, 'one history object and the latest copy')

    // #794 read-only status check: matches right after a backup, differs after an edit, writes nothing.
    assert.match(byTestId('cloud-backup-check-hint').textContent, /Not checked yet/)
    const putsBefore = requests.filter(r => r.startsWith('PUT')).length
    await act(async () => byTestId('cloud-backup-check-status').click())
    await settle()
    assert.equal(byTestId('cloud-backup-check-result').dataset.state, 'MATCHED')
    assert.equal(requests.filter(r => r.startsWith('PUT')).length, putsBefore, 'checking uploads nothing')
    persistLibrary({ songs: [{ id: 'song-1', title: 'Cloud Song', artist: 'A', rawContent: '[A]Edited words', isDeleted: false }], setlists: [] })
    await act(async () => { window.dispatchEvent(new window.Event('focus')) })
    assert.match(byTestId('cloud-backup-check-hint').textContent, /changed since the last check/)
    await act(async () => byTestId('cloud-backup-check-status').click())
    await settle()
    assert.equal(byTestId('cloud-backup-check-result').dataset.state, 'DIFFERENT')
    persistLibrary({ songs: [{ id: 'song-1', title: 'Cloud Song', artist: 'A', rawContent: '[G]Secret words', isDeleted: false }], setlists: [] })
    for (const o of objects.values()) assert.ok(!Buffer.from(o.data).toString('utf8').includes('Secret words'), 'ciphertext only')
    assert.equal(document.querySelectorAll('[data-testid="cloud-backup-restore"]').length, 1)

    let opened = 0
    dom.window.addEventListener(center.OPEN_BACKUP_CENTER_EVENT, () => { opened++ })
    await act(async () => byTestId('cloud-backup-restore').click())
    await settle()
    assert.equal(opened, 1)
    assert.equal(closed(), 1)
    const incoming = center.takeIncomingRestore()
    assert.match(incoming.sourceLabel, /^Cloud backup \(/)
    assert.equal(JSON.parse(incoming.text).songs[0].rawContent, '[G]Secret words')
  } finally {
    dom.window.URL.createObjectURL = origCreate
    await act(async () => root.unmount())
  }
})

test('#689 dialog: forgetting the code keeps cloud data and the switch; turning off keeps the code', async () => {
  const code = settings.readRecoveryCode()
  assert.ok(code)
  const before = objects.size
  const { root } = await mount()
  // Tabs: Backup first; the recovery code sits behind its own button there.
  assert.deepEqual([...document.querySelectorAll('[role="tab"]')].map(t => [t.textContent.trim(), t.getAttribute('aria-selected')]),
    [['Backup', 'true'], ['Share', 'false'], ['Received', 'false']])
  assert.equal(byTestId('cloud-backup-forget'), null, 'code controls stay folded until asked for')
  await act(async () => byTestId('cloud-backup-code-settings').click())
  await act(async () => byTestId('cloud-backup-forget').click())
  await act(async () => byTestId('cloud-backup-forget-confirm').click())
  await settle()
  assert.equal(settings.readRecoveryCode(), null)
  assert.equal(objects.size, before)
  await act(async () => byTestId('cloud-tab-share').click())
  assert.ok(byTestId('cloud-share-needs-code'), 'Share asks for a recovery code first')
  await act(async () => byTestId('cloud-tab-backup').click())
  assert.equal(settings.isCloudBackupEnabled(), true)
  // Entering the same code again finds the same backups.
  await act(async () => {
    const input = byTestId('cloud-backup-code-input')
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set
    setter.call(input, code.toLowerCase().replaceAll('-', ' '))
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  await act(async () => byTestId('cloud-backup-use-code').click())
  await settle()
  assert.equal(settings.readRecoveryCode(), code)
  assert.equal(document.querySelectorAll('[data-testid="cloud-backup-restore"]').length, 1)
  settings.setCloudBackupEnabled(false)
  await settle()
  assert.equal(settings.readRecoveryCode(), code)
  assert.equal(byTestId('cloud-backup-status').textContent, 'Off')
  await act(async () => root.unmount())
})

test('#801 status result: fresh cloud result stays visible, early UNVERIFIED is not hidden, library events invalidate', async () => {
  localStorage.clear(); requests.length = 0; objects.clear()
  const lib = rawContent => persistLibrary({ songs: [{ id: 'song-1', title: 'Cloud Song', artist: 'A', rawContent, isDeleted: false }], setlists: [] })
  lib('[G]Hello')
  settings.setCloudBackupEnabled(true)
  const { root } = await mount()
  const check = async () => { await act(async () => byTestId('cloud-backup-check-status').click()); await settle() }
  try {
    await act(async () => byTestId('cloud-backup-create-code').click())
    await settle()
    await act(async () => document.querySelector('input[type="checkbox"]').click())
    await act(async () => byTestId('cloud-backup-keep-code').click())
    await settle()
    await act(async () => byTestId('cloud-backup-now').click())
    await settle()

    // Another device uploads while this dialog keeps its older listing: the fresh result must stay visible, again and again.
    await act(async () => byTestId('cloud-backup-now').click())
    await settle()
    await check()
    assert.equal(byTestId('cloud-backup-check-result')?.dataset.state, 'MATCHED')
    await check()
    assert.equal(byTestId('cloud-backup-check-result')?.dataset.state, 'MATCHED')

    // A library change from another window (external event) invalidates the shown result at once.
    await act(async () => { window.dispatchEvent(new window.CustomEvent('gtar-library-external-change', { detail: 'x' })) })
    assert.equal(byTestId('cloud-backup-check-result'), null)
    assert.match(byTestId('cloud-backup-check-hint').textContent, /changed since the last check/)

    // A save in this window (persisted event) does too.
    await check()
    assert.equal(byTestId('cloud-backup-check-result')?.dataset.state, 'MATCHED')
    lib('[A]Changed')
    await act(async () => { window.dispatchEvent(new window.Event('gtar-library-persisted')) })
    assert.equal(byTestId('cloud-backup-check-result'), null)

    // A damaged history record is UNVERIFIED (never MATCHED), and that early result is shown although the listing is nonempty.
    lib('[G]Hello')
    localStorage.setItem('gtar_performance_history_v1', JSON.stringify({ version: 1, records: [{ id: 'bad' }], purged: [] }))
    await check()
    assert.equal(byTestId('cloud-backup-check-result')?.dataset.state, 'UNVERIFIED')
  } finally {
    await act(async () => root.unmount())
  }
})
