const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')

for (const ext of ['.ts', '.tsx']) {
  require.extensions[ext] = (module, filename) => module._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8').replaceAll('import.meta.env', '({DEV:false})'), {
      fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText,
    filename
  )
}
require.extensions['.png'] = module => { module.exports = '/logo.png' }

// A DEV build: the build gate is on, exactly as vite defines it for dev/preview builds.
global.__GTAR_CLOUD_BACKUP_BUILD__ = true

const ORIGIN = 'https://dev.gtar-web.pages.dev'
const { JSDOM } = require('jsdom')
const dom = new JSDOM('<div id="root"></div>', { url: `${ORIGIN}/` })
Object.assign(global, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node,
  KeyboardEvent: dom.window.KeyboardEvent, requestAnimationFrame: cb => setTimeout(cb, 0), cancelAnimationFrame: id => clearTimeout(id) })
require('./helpers/fakeLocks.cjs').installNavigatorLocks()
const React = require('react')
const { act } = React
const { createRoot } = require('react-dom/client')
const { handleCloudBackup } = require('../workers/cloudBackupWorker.ts')
const { onRequest } = require('../functions/cloudbackup-api/[[path]].ts')
const { persistLibrary } = require('../src/utils/syncJournal.ts')
const { generateRecoveryCode } = require('../src/utils/cloudStorage/vault.ts')
const sharing = require('../src/utils/cloudSharing.ts')
const { useCloudShareLinks } = require('../src/utils/useCloudShareLinks.ts')
const CloudSetlistSharing = require('../src/components/CloudSetlistSharing.tsx').default

const objects = new Map()
let version = 0
const bucket = {
  async put(key, value, options = {}) {
    if (options.onlyIf?.etagMatches && objects.get(key)?.etag !== options.onlyIf.etagMatches) return null
    const data = typeof value === 'string' ? new TextEncoder().encode(value).buffer : value.slice(0)
    const o = { key, data, size: data.byteLength, uploaded: new Date(), etag: `e${++version}` }
    objects.set(key, o)
    return o
  },
  async get(key) { const o = objects.get(key); return o ? { ...o, arrayBuffer: async () => o.data.slice(0) } : null },
  async list({ prefix }) { return { objects: [...objects.values()].filter(o => o.key.startsWith(prefix)), truncated: false } },
  async delete(keys) { for (const k of [].concat(keys)) objects.delete(k) },
}
const requests = []
global.fetch = async (url, init = {}) => {
  requests.push(`${init.method || 'GET'} ${url}`)
  const request = new Request(`${ORIGIN}${url}`, { ...init, headers: { ...init.headers, ...(init.method && init.method !== 'GET' ? { Origin: ORIGIN } : {}) } })
  return onRequest({ request, env: { CLOUDBACKUP_WORKER: { fetch: r => handleCloudBackup(r, {
    CLOUDBACKUP_MODE: 'enabled', CLOUDBACKUP_ORIGIN: ORIGIN, CLOUDBACKUP_BUCKET: bucket,
  }) } } })
}

const settle = async (ms = 40) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise(r => setTimeout(r, ms)) }) }
const button = text => [...document.querySelectorAll('button')].find(b => b.textContent.includes(text))
const byTestId = id => document.querySelector(`[data-testid="${id}"]`)
const click = async el => { assert.ok(el, 'element exists'); await act(async () => { el.click() }); await settle() }
const choose = async (el, value) => {
  Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value').set.call(el, value)
  await act(async () => { el.dispatchEvent(new dom.window.Event('change', { bubbles: true })) })
  await settle()
}

const songs = [
  { id: 'song-1', title: 'Amazing Grace', artist: 'Newton', key: 'G', rawContent: '[G]Amazing grace', isDeleted: false },
  { id: 'song-2', title: 'How Great', artist: 'Tomlin', key: 'C', rawContent: '[C]The splendor', isDeleted: false },
  { id: 'song-3', title: 'Private Song', artist: 'Me', key: 'D', rawContent: 'never shared', isDeleted: false },
]
const sunday = ids => ({ id: 'set-1', name: 'Sunday', createdAt: 0, songs: ids.map((id, position) => ({ entryId: `e${position}`, position, id, title: songs.find(s => s.id === id).title })) })
const code = generateRecoveryCode()

async function mountSharing(props = {}) {
  const root = createRoot(document.getElementById('root'))
  let closed = 0
  // Both tabs of the dialog at once: Share (publisher) and Received (links opened here).
  const view = v => React.createElement(CloudSetlistSharing, { view: v, code, onClose: () => { closed++ }, ...props })
  await act(async () => { root.render(React.createElement(React.Fragment, null, view('share'), view('received'))) })
  await settle()
  return { root, closed: () => closed }
}

test('#690 publisher: publish, unchanged publish, copyable link, then a recipient opens it and checks for updates', async () => {
  localStorage.clear()
  persistLibrary({ songs, setlists: [sunday(['song-1'])] })
  let ui = await mountSharing()
  assert.equal(byTestId('cloud-share-followed-empty').textContent.includes('show up here'), true)
  assert.deepEqual(requests, [], 'nothing is requested until a setlist is chosen')
  await choose(byTestId('cloud-share-setlist'), 'set-1')
  assert.equal(byTestId('cloud-share-state').textContent, 'Not shared yet.')
  await click(byTestId('cloud-share-publish'))
  assert.match(byTestId('cloud-share-feedback').textContent, /Published revision 1 \(1 songs\)/)
  assert.match(byTestId('cloud-share-state').textContent, /^Shared: revision 1/)
  const link = byTestId('cloud-share-link').value
  assert.match(link, /^https:\/\/dev\.gtar-web\.pages\.dev\/\?cloudSetlist=[0-9a-f]{32}#k=/)
  await click(byTestId('cloud-share-publish'))
  assert.match(byTestId('cloud-share-feedback').textContent, /No changes since revision 1/)
  await act(async () => { ui.root.unmount() })

  // Recipient opens the link: same import preview as the existing share link, URL cleaned at once.
  dom.reconfigure({ url: link })
  let incoming = null
  let hook
  const Host = () => { hook = useCloudShareLinks(value => { incoming = value }, () => {}); return null }
  const root = createRoot(document.getElementById('root'))
  await act(async () => { root.render(React.createElement(Host)) })
  await settle()
  assert.equal(window.location.href, `${ORIGIN}/`, 'link and key leave the address bar')
  assert.equal(incoming.name, 'Sunday')
  assert.deepEqual(incoming.songs.map(s => s.title), ['Amazing Grace'])
  assert.equal(sharing.readFollowedShares()[0].importedRevision, null, 'opening is not importing')
  hook.afterImport(incoming)
  assert.equal(sharing.readFollowedShares()[0].importedRevision, 1)
  await act(async () => { root.unmount() })

  // Publisher adds a song and publishes revision 2.
  persistLibrary({ songs, setlists: [sunday(['song-1', 'song-2'])] })
  ui = await mountSharing()
  await choose(byTestId('cloud-share-setlist'), 'set-1')
  await click(byTestId('cloud-share-publish'))
  assert.match(byTestId('cloud-share-feedback').textContent, /Published revision 2/)

  // Recipient: manual check, local vs cloud revision, change preview, then the existing import preview.
  await click(byTestId('cloud-share-check'))
  assert.match(byTestId('cloud-share-followed').textContent, /This device: revision 1 · Cloud: revision 2/)
  await click(byTestId('cloud-share-preview'))
  assert.match(byTestId('cloud-share-changes').textContent, /Added: How Great/)
  let opened = null
  window.addEventListener(sharing.OPEN_SHARED_SETLIST_EVENT, event => { opened = event.detail }, { once: true })
  await click(byTestId('cloud-share-open-import'))
  assert.deepEqual(opened.setlist.songs.map(s => s.title), ['Amazing Grace', 'How Great'])
  assert.equal(ui.closed(), 1)
  assert.equal(sharing.readFollowedShares()[0].importedRevision, 1, 'not imported until the user imports')
  opened.onImported()
  assert.equal(sharing.readFollowedShares()[0].importedRevision, 2)
  await act(async () => { ui.root.unmount() })
})

test('#690 publisher: turning off the link stops it for recipients; publishing again makes a new link', async () => {
  const ui = await mountSharing()
  await choose(byTestId('cloud-share-setlist'), 'set-1')
  const oldLink = byTestId('cloud-share-link').value
  await click(byTestId('cloud-share-revoke'))
  await click(byTestId('cloud-share-revoke-confirm'))
  assert.match(byTestId('cloud-share-feedback').textContent, /Link turned off/)
  assert.equal(byTestId('cloud-share-state').textContent, 'Not shared yet.')
  await click(byTestId('cloud-share-check'))
  assert.match(byTestId('cloud-share-followed').textContent, /turned off by the person who shared it/)
  await click(byTestId('cloud-share-publish'))
  assert.match(byTestId('cloud-share-feedback').textContent, /Published revision 1/)
  assert.notEqual(byTestId('cloud-share-link').value, oldLink)
  await act(async () => { ui.root.unmount() })
})

test('#690 without a recovery code only "Shared with me" shows (no publishing)', async () => {
  const ui = await mountSharing({ code: null })
  assert.equal(byTestId('cloud-share-setlist'), null)
  assert.ok(button('Check shared setlists'))
  await act(async () => { ui.root.unmount() })
})
