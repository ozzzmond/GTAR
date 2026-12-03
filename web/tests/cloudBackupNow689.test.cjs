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

const vault = require('../src/utils/cloudStorage/vault.ts')
const { handleCloudBackup, originAllowed, MAX_BACKUP_BYTES } = require('../workers/cloudBackupWorker.ts')
const { onRequest } = require('../functions/cloudbackup-api/[[path]].ts')
const { createGatewayAdapter } = require('../src/utils/cloudStorage/gatewayAdapter.ts')

const DEV = 'https://dev.gtar-web.pages.dev'
const ORIGINS = `${DEV},https://*.gtar-web.pages.dev`
const VAULT_A = 'a'.repeat(64), VAULT_B = 'b'.repeat(64)

function memoryBucket({ failPut } = {}) {
  const objects = new Map()
  let clock = 0
  return {
    objects,
    async put(key, value, options = {}) {
      if (failPut?.(key)) throw new Error('R2 down')
      objects.set(key, { key, data: value.slice(0), size: value.byteLength, uploaded: new Date(Date.UTC(2026, 11, 3, 0, 0, clock++)), customMetadata: options.customMetadata })
    },
    async get(key) {
      const o = objects.get(key)
      return o ? { ...o, arrayBuffer: async () => o.data.slice(0) } : null
    },
    async list({ prefix }) {
      return { objects: [...objects.values()].filter(o => o.key.startsWith(prefix)), truncated: false }
    },
    async delete(keys) { for (const k of [].concat(keys)) objects.delete(k) },
  }
}
const envWith = (bucket, extra = {}) => ({ CLOUDBACKUP_MODE: 'enabled', CLOUDBACKUP_ORIGIN: ORIGINS, CLOUDBACKUP_BUCKET: bucket, ...extra })
const req = (path, { method = 'GET', origin = DEV, vault = VAULT_A, body, headers = {} } = {}) => new Request(`https://cloud.internal${path}`, {
  method, body, headers: { ...(origin ? { Origin: origin } : {}), ...(vault ? { 'X-GTAR-Vault': vault } : {}), ...headers },
})
const bytes = text => new TextEncoder().encode(text)
let tick = 1_000_000_000_000
const now = () => tick++

test('#689 recovery code: 32 Crockford characters in groups of four, normalized from loose input', () => {
  const code = vault.generateRecoveryCode()
  assert.match(code, /^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/)
  assert.notEqual(vault.generateRecoveryCode(), code)
  const fixed = vault.generateRecoveryCode(b => b.fill(255))
  assert.equal(fixed, 'ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ')
  assert.equal(vault.generateRecoveryCode(b => b.fill(0)), '0000-0000-0000-0000-0000-0000-0000-0000')
  assert.equal(vault.normalizeRecoveryCode(' abcd efgh-jkmn pqrs tvwx yz01 2345 6789 '), 'ABCDEFGHJKMNPQRSTVWXYZ0123456789')
  assert.equal(vault.normalizeRecoveryCode('OIL1'.repeat(8)), '0111'.repeat(8))
  assert.equal(vault.normalizeRecoveryCode('ABC'), null)
  assert.equal(vault.normalizeRecoveryCode('U'.repeat(32)), null)
})

test('#689 vault: id is derived from the code, encryption round-trips and detects tampering or the wrong code', async () => {
  const code = vault.generateRecoveryCode()
  const a = await vault.deriveVault(code)
  const again = await vault.deriveVault(code.toLowerCase().replaceAll('-', ' '))
  const other = await vault.deriveVault(vault.generateRecoveryCode())
  assert.match(a.id, /^[0-9a-f]{64}$/)
  assert.equal(again.id, a.id)
  assert.notEqual(other.id, a.id)
  assert.ok(!a.id.includes(vault.normalizeRecoveryCode(code).toLowerCase()), 'the id does not reveal the code')
  const json = JSON.stringify({ app: 'GTAR', songs: ['Amazing Grace'] })
  const sealed = await vault.encryptBackup(a, json)
  assert.ok(!Buffer.from(sealed).toString('utf8').includes('Amazing Grace'), 'ciphertext only')
  assert.equal(await vault.decryptBackup(again, sealed), json)
  await assert.rejects(vault.decryptBackup(other, sealed), /INTEGRITY_CHECK_FAILED/)
  const tampered = sealed.slice(); tampered[tampered.length - 1] ^= 1
  await assert.rejects(vault.decryptBackup(a, tampered), /INTEGRITY_CHECK_FAILED/)
  const future = sealed.slice(); future[0] = 9
  await assert.rejects(vault.decryptBackup(a, future), /UNKNOWN_FORMAT/)
  await assert.rejects(vault.deriveVault('not a code'), /INVALID_RECOVERY_CODE/)
})

test('#689 worker answers DISABLED unless mode, bucket and origin are all set', async () => {
  for (const env of [{}, envWith(undefined), envWith(memoryBucket(), { CLOUDBACKUP_MODE: 'disabled' }), envWith(memoryBucket(), { CLOUDBACKUP_ORIGIN: undefined })]) {
    const res = await handleCloudBackup(req('/status'), env)
    assert.equal(res.status, 503)
    assert.deepEqual(await res.json(), { error: 'DISABLED' })
  }
  const ok = await handleCloudBackup(req('/status', { origin: null, vault: null }), envWith(memoryBucket()))
  assert.deepEqual(await ok.json(), { ready: true })
})

test('#689 worker origin rules: DEV and preview subdomains only, never PROD or look-alikes', async () => {
  assert.ok(originAllowed(DEV, ORIGINS))
  assert.ok(originAllowed('https://b1200e66.gtar-web.pages.dev', ORIGINS))
  for (const bad of ['https://gtar-web.pages.dev', 'http://dev.gtar-web.pages.dev', 'https://a.b.gtar-web.pages.dev',
    'https://gtar-web.pages.dev.evil.com', 'https://evilgtar-web.pages.dev', 'null']) assert.ok(!originAllowed(bad, ORIGINS), bad)
  const bucket = memoryBucket()
  const deny = async r => { const res = await handleCloudBackup(r, envWith(bucket), now); assert.equal(res.status, 403); return res }
  await deny(req('/backups', { origin: 'https://gtar-web.pages.dev' }))
  await deny(req('/backups', { method: 'PUT', origin: null, body: bytes('x') }))
  await deny(req('/backups', { headers: { 'Sec-Fetch-Site': 'cross-site' } }))
  await deny(req('/backups', { headers: { Cookie: 'session=1' } }))
  await deny(req('/backups?x=1'))
  // Same-origin GETs carry no Origin header in browsers.
  assert.equal((await handleCloudBackup(req('/backups', { origin: null }), envWith(bucket), now)).status, 200)
  assert.equal(bucket.objects.size, 0)
})

test('#689 worker stores the newest backup, keeps a bounded history and serves both', async () => {
  const bucket = memoryBucket()
  const env = envWith(bucket)
  const ids = []
  for (let i = 1; i <= 7; i++) {
    const res = await handleCloudBackup(req('/backups', { method: 'PUT', body: bytes(`backup-${i}`) }), env, now)
    assert.equal(res.status, 200)
    ids.push((await res.json()).id)
  }
  const list = await (await handleCloudBackup(req('/backups'), env, now)).json()
  assert.deepEqual(list.backups.map(b => b.id), ids.slice(2).reverse(), 'five newest, newest first')
  const latest = await handleCloudBackup(req('/backups/latest'), env, now)
  assert.equal(await latest.text(), 'backup-7')
  assert.equal(latest.headers.get('X-GTAR-Backup-Id'), ids[6])
  assert.equal(await (await handleCloudBackup(req(`/backups/${ids[3]}`), env, now)).text(), 'backup-4')
  assert.equal((await handleCloudBackup(req(`/backups/${ids[0]}`), env, now)).status, 404, 'pruned')
  // Another vault sees nothing.
  assert.deepEqual(await (await handleCloudBackup(req('/backups', { vault: VAULT_B }), env, now)).json(), { backups: [] })
  assert.equal((await handleCloudBackup(req('/backups/latest', { vault: VAULT_B }), env, now)).status, 404)
})

test('#689 worker keeps the last known-good backup when an upload fails', async () => {
  let failing = false
  const bucket = memoryBucket({ failPut: key => failing && key.includes('/h/') })
  const env = envWith(bucket)
  await handleCloudBackup(req('/backups', { method: 'PUT', body: bytes('good') }), env, now)
  failing = true
  const res = await handleCloudBackup(req('/backups', { method: 'PUT', body: bytes('new') }), env, now)
  assert.equal(res.status, 503)
  assert.equal(await (await handleCloudBackup(req('/backups/latest'), env, now)).text(), 'good')
})

test('#689 worker rejects bad vault ids, bad backup ids, empty and oversized uploads', async () => {
  const env = envWith(memoryBucket())
  assert.equal((await handleCloudBackup(req('/backups', { vault: 'short' }), env, now)).status, 400)
  assert.equal((await handleCloudBackup(req('/backups', { vault: null }), env, now)).status, 400)
  assert.equal((await handleCloudBackup(req('/backups/..%2Fother'), env, now)).status, 400)
  assert.equal((await handleCloudBackup(req('/backups', { method: 'DELETE' }), env, now)).status, 400)
  assert.equal((await handleCloudBackup(req('/backups', { method: 'PUT', body: new Uint8Array(0) }), env, now)).status, 413)
  const big = await handleCloudBackup(req('/backups', { method: 'PUT', body: new Uint8Array(MAX_BACKUP_BYTES + 1) }), env, now)
  assert.equal(big.status, 413)
})

test('#689 end to end: adapter → Pages function → Worker, encrypted on the device', async () => {
  const bucket = memoryBucket()
  const env = { CLOUDBACKUP_WORKER: { fetch: r => handleCloudBackup(r, envWith(bucket), now) } }
  const adapter = createGatewayAdapter((url, init) => onRequest({
    request: new Request(`${DEV}${url}`, { ...init, headers: { ...init.headers, ...(init.method === 'PUT' ? { Origin: DEV } : {}), Cookie: 'session=x' } }),
    env,
  }))
  assert.deepEqual(await adapter.status(), { state: 'READY' })
  const v = await vault.deriveVault(vault.generateRecoveryCode())
  const json = JSON.stringify({ app: 'GTAR', exportType: 'FULL_BACKUP', songs: [{ title: 'Secret Song' }] })
  const sealed = await vault.encryptBackup(v, json)
  const uploaded = await adapter.upload(v.id, sealed)
  assert.equal(uploaded.size, sealed.byteLength)
  for (const o of bucket.objects.values()) assert.ok(!Buffer.from(o.data).toString('utf8').includes('Secret Song'), 'bucket holds ciphertext only')
  const [entry] = await adapter.list(v.id)
  assert.equal(entry.id, uploaded.id)
  assert.equal(await vault.decryptBackup(v, await adapter.download(v.id, 'latest')), json)
  assert.equal(await vault.decryptBackup(v, await adapter.download(v.id, entry.id)), json)
  assert.equal(await adapter.download(v.id, '0000000aa-00000000'), null)
  await assert.rejects(adapter.download(v.id, '../x'), /INVALID_REQUEST/)
  const offline = createGatewayAdapter(async () => { throw new TypeError('offline') })
  await assert.rejects(offline.upload(v.id, sealed), /NETWORK/)
})

test('#689 restore handoff: the center takes a cloud backup once, through the file restore preview', async () => {
  const { JSDOM } = require('jsdom')
  require('./helpers/fakeLocks.cjs').installNavigatorLocks()
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' })
  const prior = { window: global.window, document: global.document, localStorage: global.localStorage, act: global.IS_REACT_ACT_ENVIRONMENT, Event: global.Event }
  Object.assign(global, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, IS_REACT_ACT_ENVIRONMENT: true, Event: dom.window.Event })
  const React = require('react')
  const { act } = React
  const { createRoot } = require('react-dom/client')
  const { createBackupPayload } = require('../src/utils/jsonBackup.ts')
  const center = require('../src/utils/backupCenter.ts')
  const { DeviceBackupCard } = require('../src/components/DeviceBackupCard.tsx')
  const song = { id: 'song-1', title: 'Cloud Song', artist: 'A', rawContent: '[G]Words', isDeleted: false }
  let opened = 0
  dom.window.addEventListener(center.OPEN_BACKUP_CENTER_EVENT, () => { opened++ })
  center.openBackupCenterWithRestore({ text: JSON.stringify(createBackupPayload([song], [])), sourceLabel: 'Cloud backup (today)' })
  assert.equal(opened, 1)
  let restored = false
  const root = createRoot(document.getElementById('root'))
  const props = { isOpen: true, allSongs: [], setlists: [], onImportAllSongs: () => { restored = true }, onFullRestore: () => { restored = true }, onSmartMerge: () => { restored = true } }
  try {
    await act(async () => { root.render(React.createElement(DeviceBackupCard, props)) })
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })
    assert.match(document.body.textContent, /Cloud backup \(today\)/)
    assert.ok([...document.querySelectorAll('button')].some(b => b.textContent.includes('Replace device')))
    assert.equal(restored, false, 'nothing changes before the user confirms')
    assert.equal(center.takeIncomingRestore(), null, 'taken once')
    // A bad handover is reported and changes nothing.
    await act(async () => { root.render(React.createElement(DeviceBackupCard, { ...props, isOpen: false })) })
    center.openBackupCenterWithRestore({ text: '{"nope":1}', sourceLabel: 'Cloud backup (bad)' })
    await act(async () => { root.render(React.createElement(DeviceBackupCard, props)) })
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })
    assert.match(document.body.textContent, /Cloud backup \(bad\) cannot be restored/)
    assert.equal(restored, false)
  } finally {
    await act(async () => root.unmount())
    Object.assign(global, { window: prior.window, document: prior.document, localStorage: prior.localStorage, IS_REACT_ACT_ENVIRONMENT: prior.act, Event: prior.Event })
  }
})
