const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

require.extensions['.ts'] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, 'utf8').replaceAll('import.meta.env', '({})'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename)

const vault = require('../src/utils/cloudStorage/vault.ts')
const passkey = require('../src/utils/cloudStorage/passkey.ts')
const { handleCloudBackup, MAX_PASSKEY_BYTES } = require('../workers/cloudBackupWorker.ts')
const { createGatewayAdapter } = require('../src/utils/cloudStorage/gatewayAdapter.ts')
const settings = require('../src/utils/cloudBackupSettings.ts')

const web = path.resolve(__dirname, '..')
const DEV = 'https://dev.gtar-web.pages.dev'
const VAULT_A = 'a'.repeat(64), VAULT_B = 'b'.repeat(64)
const HASH = 'c'.repeat(64)

function memoryBucket() {
  const objects = new Map()
  return {
    objects,
    async put(key, value, options = {}) { objects.set(key, { key, data: value.slice(0), size: value.byteLength, uploaded: new Date(), customMetadata: options.customMetadata }) },
    async get(key) { const o = objects.get(key); return o ? { ...o, arrayBuffer: async () => o.data.slice(0) } : null },
    async list({ prefix }) { return { objects: [...objects.values()].filter(o => o.key.startsWith(prefix)), truncated: false } },
    async delete(keys) { for (const k of [].concat(keys)) objects.delete(k) },
  }
}
const env = bucket => ({ CLOUDBACKUP_MODE: 'enabled', CLOUDBACKUP_ORIGIN: DEV, CLOUDBACKUP_BUCKET: bucket })
const call = (bucket, pathname, { method = 'GET', vaultId, body } = {}) => handleCloudBackup(new Request(`https://cloud.internal${pathname}`, {
  method, body, headers: { Origin: DEV, ...(vaultId ? { 'X-GTAR-Vault': vaultId } : {}) },
}), env(bucket))

test('#773 wrapped code opens only with the same PRF secret and credential', async () => {
  const code = vault.generateRecoveryCode()
  const prf = crypto.getRandomValues(new Uint8Array(32))
  const wrapped = await passkey.wrapRecoveryCode(code, prf, HASH)
  assert.equal(wrapped[0], 1)
  assert.equal(await passkey.unwrapRecoveryCode(wrapped, prf, HASH), code)
  // Plain passkey sign-in without the secret, another secret, or another credential address all fail.
  await assert.rejects(passkey.unwrapRecoveryCode(wrapped, crypto.getRandomValues(new Uint8Array(32)), HASH), { code: 'PASSKEY_UNLOCK_FAILED' })
  await assert.rejects(passkey.unwrapRecoveryCode(wrapped, prf, 'd'.repeat(64)), { code: 'PASSKEY_UNLOCK_FAILED' })
  await assert.rejects(passkey.unwrapRecoveryCode(new Uint8Array(5), prf, HASH), { code: 'PASSKEY_UNLOCK_FAILED' })
  // The wrapped bytes do not contain the code.
  assert.ok(!Buffer.from(wrapped).toString('latin1').includes(vault.normalizeRecoveryCode(code)))
  await assert.rejects(passkey.wrapRecoveryCode('not a code', prf, HASH), { code: 'INVALID_RECOVERY_CODE' })
})

test('#773 credential hash is the SHA-256 of the credential id', async () => {
  const hash = await passkey.credentialHash(new Uint8Array([1, 2, 3]))
  assert.equal(hash, require('node:crypto').createHash('sha256').update(Buffer.from([1, 2, 3])).digest('hex'))
})

test('#773 worker stores, serves and removes passkey ciphertext; removal needs the vault', async () => {
  const bucket = memoryBucket()
  const data = new Uint8Array([9, 8, 7])
  assert.equal((await call(bucket, `/passkeys/${HASH}`)).status, 404)
  assert.equal((await call(bucket, `/passkeys/${HASH}`, { method: 'PUT', body: data })).status, 400) // no vault id
  assert.equal((await call(bucket, `/passkeys/${HASH}`, { method: 'PUT', vaultId: VAULT_A, body: data })).status, 200)
  // A fresh browser has no vault id: GET works by credential hash alone.
  const got = await call(bucket, `/passkeys/${HASH}`)
  assert.equal(got.status, 200)
  assert.deepEqual([...new Uint8Array(await got.arrayBuffer())], [9, 8, 7])
  // No overwrite from another vault; no delete from another vault.
  assert.equal((await call(bucket, `/passkeys/${HASH}`, { method: 'PUT', vaultId: VAULT_B, body: new Uint8Array([1]) })).status, 403)
  assert.equal((await call(bucket, `/passkeys/${HASH}`, { method: 'DELETE', vaultId: VAULT_B })).status, 403)
  assert.equal((await call(bucket, `/passkeys/${HASH}`)).status, 200)
  assert.equal((await call(bucket, `/passkeys/${HASH}`, { method: 'DELETE', vaultId: VAULT_A })).status, 200)
  assert.equal((await call(bucket, `/passkeys/${HASH}`)).status, 404)
})

test('#773 worker rejects bad ids, oversize and empty bodies, and does not touch vault backups', async () => {
  const bucket = memoryBucket()
  assert.equal((await call(bucket, '/passkeys/short')).status, 400)
  assert.equal((await call(bucket, `/passkeys/${HASH}`, { method: 'PUT', vaultId: VAULT_A, body: new Uint8Array(MAX_PASSKEY_BYTES + 1) })).status, 413)
  assert.equal((await call(bucket, `/passkeys/${HASH}`, { method: 'PUT', vaultId: VAULT_A, body: new Uint8Array(0) })).status, 413)
  assert.equal(bucket.objects.size, 0)
  await call(bucket, `/passkeys/${HASH}`, { method: 'PUT', vaultId: VAULT_A, body: new Uint8Array([1]) })
  assert.deepEqual([...bucket.objects.keys()], [`p/${HASH}`])
  assert.equal((await call(bucket, '/backups', { vaultId: VAULT_A })).status, 200)
})

test('#773 gateway adapter passkey store calls /passkeys and validates the hash', async () => {
  const seen = []
  const adapter = createGatewayAdapter(async (input, init) => { seen.push([input, init.method, init.headers?.['X-GTAR-Vault']]); return init.method === 'GET' ? new Response(null, { status: 404 }) : Response.json({}) })
  await adapter.passkeys.put(HASH, VAULT_A, new Uint8Array([1]))
  assert.equal(await adapter.passkeys.get(HASH), null)
  await adapter.passkeys.remove(HASH, VAULT_A)
  assert.deepEqual(seen, [
    [`/cloudbackup-api/passkeys/${HASH}`, 'PUT', VAULT_A],
    [`/cloudbackup-api/passkeys/${HASH}`, 'GET', undefined],
    [`/cloudbackup-api/passkeys/${HASH}`, 'DELETE', VAULT_A],
  ])
  await assert.rejects(adapter.passkeys.get('../x'), { code: 'INVALID_REQUEST' })
})

test('#773 passkey hash storage keeps only the public hash', () => {
  const data = {}
  const s = { getItem: k => data[k] ?? null, setItem: (k, v) => { data[k] = v }, removeItem: k => { delete data[k] } }
  assert.equal(settings.readPasskeyHash(s), null)
  settings.savePasskeyHash(HASH, s)
  assert.equal(settings.readPasskeyHash(s), HASH)
  settings.forgetPasskeyHash(s)
  assert.equal(settings.readPasskeyHash(s), null)
})

test('#773 dialog offers passkey as optional, keeps the recovery code, and loads passkey code lazily', () => {
  const src = fs.readFileSync(path.join(web, 'src/components/CloudBackupDialog.tsx'), 'utf8')
  for (const id of ['cloud-backup-passkey-unlock', 'cloud-backup-passkey-setup', 'cloud-backup-passkey-remove']) assert.ok(src.includes(id), id)
  assert.ok(src.includes("import('../utils/cloudStorage/passkey')"))
  assert.ok(!/^import .*cloudStorage\/passkey/m.test(src))
  assert.ok(src.includes('The recovery code always works too'))
  // Cancelled or failed unlock must not save a code: keepCode only runs after unwrap succeeds.
  assert.ok(/keepCode\(await pk\.unwrapRecoveryCode/.test(src))
})
