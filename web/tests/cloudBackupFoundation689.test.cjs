const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8').replaceAll('import.meta.env', '({})'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename)

const web = path.resolve(__dirname, '..')
const read = rel => fs.readFileSync(path.join(web, rel), 'utf8')
const settings = require('../src/utils/cloudBackupSettings.ts')
const { createGatewayAdapter } = require('../src/utils/cloudStorage/gatewayAdapter.ts')
const { onRequest } = require('../functions/cloudbackup-api/[[path]].ts')

const store = (initial = {}) => {
  const data = { ...initial }
  return { data, getItem: k => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v) } }
}

test('#689 switch is off by default and off whenever the build gate is off', () => {
  assert.equal(settings.isCloudBackupEnabled(store(), true), false)
  assert.equal(settings.isCloudBackupEnabled(store({ gtar_cloud_backup: '1' }), true), true)
  // A device that turned it on in DEV stays off in a build without the gate (PROD, GTAR1).
  assert.equal(settings.isCloudBackupEnabled(store({ gtar_cloud_backup: '1' }), false), false)
  // Node has no build define, so the module itself reports the gate as off.
  assert.equal(settings.cloudBackupBuildEnabled, false)
  assert.equal(settings.isCloudBackupEnabled(store({ gtar_cloud_backup: '1' })), false)
})

test('#689 turning the switch off keeps other stored cloud settings', () => {
  const s = store({ gtar_cloud_backup: '1', gtar_cloud_backup_history: '5' })
  settings.setCloudBackupEnabled(false, s)
  assert.deepEqual(s.data, { gtar_cloud_backup: '0', gtar_cloud_backup_history: '5' })
})

test('#689 endpoint answers 503 DISABLED where the binding is absent', async () => {
  for (const env of [{}, { CLOUDBACKUP_WORKER: undefined }]) {
    const res = await onRequest({ request: new Request('https://gtar.test/cloudbackup-api/status'), env })
    assert.equal(res.status, 503)
    assert.equal(res.headers.get('Cache-Control'), 'no-store')
    assert.deepEqual(await res.json(), { error: 'DISABLED' })
  }
})

test('#689 endpoint forwards only transport headers to a bound Worker', async () => {
  let seen
  const expected = Response.json({ ready: true })
  const request = new Request('https://gtar.test/cloudbackup-api/status', { headers: {
    Origin: 'https://gtar.test', Accept: 'application/json', Cookie: 'session=x', Authorization: 'Bearer y', 'Cf-Access-Jwt-Assertion': 'z',
  } })
  const res = await onRequest({ request, env: { CLOUDBACKUP_WORKER: { fetch: r => { seen = r; return Promise.resolve(expected) } } } })
  assert.equal(res, expected)
  assert.equal(new URL(seen.url).pathname, '/status')
  assert.equal(seen.headers.get('Origin'), 'https://gtar.test')
  for (const h of ['Cookie', 'Authorization', 'Cf-Access-Jwt-Assertion']) assert.equal(seen.headers.get(h), null)
})

test('#689 gateway adapter maps status answers and never retries', async () => {
  const calls = []
  const adapter = r => createGatewayAdapter(async (url, init) => { calls.push({ url, init }); return r() })
  assert.deepEqual(await adapter(() => Response.json({ error: 'DISABLED' }, { status: 503 })).status(), { state: 'DISABLED' })
  assert.deepEqual(await adapter(() => Response.json({ ready: true })).status(), { state: 'READY' })
  assert.deepEqual(await adapter(() => new Response('oops', { status: 500 })).status(), { state: 'UNAVAILABLE', reason: 'HTTP_500' })
  assert.deepEqual(await adapter(() => { throw new TypeError('offline') }).status(), { state: 'UNAVAILABLE', reason: 'NETWORK' })
  assert.equal(calls.length, 4)
  assert.ok(calls.every(c => c.url === '/cloudbackup-api/status' && c.init.method === 'GET'))
})

test('#689 cloud code is loaded only after the switch is on (no static import, no request while off)', () => {
  const row = read('src/components/CloudBackupRow.tsx')
  assert.doesNotMatch(row, /^import[^\n]*gatewayAdapter/m, 'gateway adapter must only be imported dynamically')
  assert.match(row, /if \(!enabled\) return\n/, 'effect must bail out before any work while off')
  assert.match(row, /import\('\.\.\/utils\/cloudStorage\/gatewayAdapter'\)/)
  const header = read('src/components/Header.tsx')
  assert.match(header, /\{cloudBackupBuildEnabled && <CloudBackupRow /)
  // Only the row may import cloud storage code; nothing else in src reaches it statically.
  const offenders = []
  const walk = dir => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p)
    else if (/\.tsx?$/.test(e.name) && !p.includes(`${path.sep}cloudStorage${path.sep}`) && /^import[^\n]*cloudStorage\/gatewayAdapter/m.test(fs.readFileSync(p, 'utf8'))) offenders.push(p)
  } }
  walk(path.join(web, 'src'))
  assert.deepEqual(offenders, [])
})

test('#689 build gate: main/release builds (PROD, GTAR1) never enable Cloud Backup', () => {
  const vite = read('vite.config.ts')
  assert.match(vite, /const isCloudBackupBuild = !isProd\n/)
  assert.match(vite, /__GTAR_CLOUD_BACKUP_BUILD__: JSON\.stringify\(isCloudBackupBuild\),/)
  assert.match(read('src/utils/cloudBackupSettings.ts'), /VITE_GTAR1_RELEASE === '1'\n\s*\? false/)
})

test('#689 release safety: no wrangler config binds a cloud backup Worker or R2 bucket', () => {
  const files = fs.readdirSync(web).filter(f => /^wrangler.*\.jsonc?$/.test(f))
  assert.ok(files.includes('wrangler.jsonc'))
  for (const f of files) {
    const text = read(f)
    assert.doesNotMatch(text, /CLOUDBACKUP/i, `${f} must not bind Cloud Backup until the owner approves`)
    assert.doesNotMatch(text, /r2_buckets/, `${f} must not bind an R2 bucket until the owner approves`)
  }
})
