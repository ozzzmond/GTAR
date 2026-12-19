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
const { handleCloudBackup, MAX_NAMES_BYTES } = require('../workers/cloudBackupWorker.ts')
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

const names = require('../src/utils/cloudStorage/backupNames.ts')
const crypto825 = { encrypt: vault.encryptBackup, decrypt: vault.decryptBackup }
const call = (bucket, path, opts) => handleCloudBackup(req(path, opts), envWith(bucket), now)

/** An adapter that talks to the real Worker handler through an in-memory bucket. */
function adapterOver(bucket, { oldWorker = false } = {}) {
  const fetchImpl = async (url, init) => {
    const path = new URL(url, 'https://x.test').pathname.replace(/^\/cloudbackup-api/, '')
    if (oldWorker && path === '/backup-names') return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
    return handleCloudBackup(new Request(`https://cloud.internal${path}`, { method: init.method, body: init.body, headers: { ...init.headers, Origin: DEV } }), envWith(bucket), now)
  }
  return createGatewayAdapter(fetchImpl)
}

test('#825 Worker stores and returns the names blob per vault, with limits', async () => {
  const bucket = memoryBucket()
  assert.equal((await call(bucket, '/backup-names')).status, 404)
  assert.equal((await call(bucket, '/backup-names', { method: 'PUT', body: new Uint8Array(0) })).status, 413)
  assert.equal((await call(bucket, '/backup-names', { method: 'PUT', body: new Uint8Array(MAX_NAMES_BYTES + 1) })).status, 413)
  assert.equal((await call(bucket, '/backup-names', { method: 'PUT', body: bytes('opaque') })).status, 200)
  const got = await call(bucket, '/backup-names')
  assert.equal(new TextDecoder().decode(await got.arrayBuffer()), 'opaque')
  assert.equal((await call(bucket, '/backup-names', { vault: VAULT_B })).status, 404)
  assert.equal((await call(bucket, '/backup-names', { vault: null })).status, 400)
  assert.equal((await call(bucket, '/backup-names', { method: 'PUT', origin: null, body: bytes('x') })).status, 403)
  assert.ok(bucket.objects.has(`v/${VAULT_A}/names`))
})

test('#825 names do not disturb backups or history', async () => {
  const bucket = memoryBucket()
  await call(bucket, '/backups', { method: 'PUT', body: bytes('one') })
  await call(bucket, '/backup-names', { method: 'PUT', body: bytes('names') })
  const list = await (await call(bucket, '/backups')).json()
  assert.equal(list.backups.length, 1)
})

test('#825 names sync across devices through the encrypted blob', async () => {
  const bucket = memoryBucket()
  const code = vault.generateRecoveryCode()
  const v = await vault.deriveVault(code)
  const live = ['b1', 'b2']
  const deviceA = adapterOver(bucket)
  const deviceB = adapterOver(bucket)
  const renamed = await names.renameInCloud(deviceA, v, crypto825, {}, 'b1', '  Before  Sunday service ', live)
  assert.deepEqual(renamed, { names: { b1: 'Before Sunday service' }, shared: true })
  const stored = bucket.objects.get(`v/${v.id}/names`)
  assert.ok(!new TextDecoder().decode(stored.data).includes('Sunday'), 'only ciphertext is stored')
  const seenOnB = await names.syncNames(deviceB, v, crypto825, {}, live)
  assert.deepEqual(seenOnB, { names: { b1: 'Before Sunday service' }, shared: true })
  // B names another backup; A's name is kept
  const second = await names.renameInCloud(deviceB, v, crypto825, seenOnB.names, 'b2', 'After', live)
  assert.deepEqual(second.names, { b1: 'Before Sunday service', b2: 'After' })
  // clear one, and a name of a deleted backup is dropped
  const cleared = await names.renameInCloud(deviceA, v, crypto825, {}, 'b1', '', ['b2'])
  assert.deepEqual(cleared.names, { b2: 'After' })
  // a device-only name is sent up on sync
  const pushed = await names.syncNames(deviceA, v, crypto825, { b2: 'After', b1: 'old' }, live)
  assert.equal(pushed.shared, true)
  assert.deepEqual((await names.readCloudNames(deviceB, v, crypto825)), { b2: 'After', b1: 'old' })
})

test('#825 an old Worker, a wrong key or damaged data keeps names on this device', async () => {
  const bucket = memoryBucket()
  const v = await vault.deriveVault(vault.generateRecoveryCode())
  const old = adapterOver(bucket, { oldWorker: true })
  assert.equal(await names.readCloudNames(old, v, crypto825), null)
  assert.deepEqual(await names.syncNames(old, v, crypto825, { b1: 'Mine', gone: 'x' }, ['b1']), { names: { b1: 'Mine' }, shared: false, reason: 'READ_INVALID_REQUEST' })
  assert.deepEqual(await names.renameInCloud(old, v, crypto825, { b1: 'Mine' }, 'b2', 'New', ['b1', 'b2']), { names: { b1: 'Mine', b2: 'New' }, shared: false, reason: 'READ_INVALID_REQUEST' })
  await call(bucket, '/backup-names', { vault: v.id, method: 'PUT', body: bytes('not encrypted at all, just junk bytes') })
  const adapter = adapterOver(bucket)
  assert.equal(await names.readCloudNames(adapter, v, crypto825), null)
  assert.deepEqual(names.sanitizeNames({ a: 'ok', b: 5, c: '   ', d: 'x'.repeat(100), e: null }), { a: 'ok', d: 'x'.repeat(60) })
})

test('#825 a failed cloud write says why', async () => {
  const bucket = memoryBucket({ failPut: key => key.endsWith('/names') })
  const v = await vault.deriveVault(vault.generateRecoveryCode())
  const adapter = adapterOver(bucket)
  const result = await names.renameInCloud(adapter, v, crypto825, {}, 'b1', 'Trial', ['b1'])
  assert.equal(result.shared, false)
  assert.deepEqual(result.names, { b1: 'Trial' })
  assert.equal(result.reason, 'WRITE_UNAVAILABLE')
  const old = await names.renameInCloud(adapterOver(memoryBucket(), { oldWorker: true }), v, crypto825, {}, 'b1', 'Trial', ['b1'])
  assert.equal(old.reason, 'READ_INVALID_REQUEST')
  const none = await names.syncNames({ id: 'x' }, v, crypto825, {}, [])
  assert.equal(none.reason, 'NO_NAMES_SUPPORT')
})
