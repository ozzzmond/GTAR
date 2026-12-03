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
  assert.deepEqual(await adapter(() => new Response('oops', { status: 500 })).status(), { state: 'UNAVAILABLE', reason: 'HTTP_500:text/plain' })
  assert.deepEqual(await adapter(() => { throw new TypeError('offline') }).status(), { state: 'UNAVAILABLE', reason: 'NETWORK:TypeError' })
  assert.equal(calls.length, 4)
  assert.ok(calls.every(c => c.url === '/cloudbackup-api/status' && c.init.method === 'GET'))
  // Cloudflare Access on DEV/previews answers a cookieless request with a login redirect (seen as Offline in QA).
  assert.ok(calls.every(c => c.init.credentials === 'same-origin'))
})

test('#689 cloud code is loaded only after the switch is on (no static import, no request while off)', () => {
  const row = read('src/components/CloudBackupRow.tsx')
  assert.match(row, /if \(!enabled\) return\n/, 'row effect must bail out before any work while off')
  assert.match(row, /import\('\.\.\/utils\/cloudStorage\/gatewayAdapter'\)/)
  const dialog = read('src/components/CloudBackupDialog.tsx')
  assert.equal((dialog.match(/if \(!enabled(?: \|\|[^)]*)?\) return\n/g) || []).length, 2, 'both dialog effects bail out while off')
  const header = read('src/components/Header.tsx')
  assert.match(header, /\{cloudBackupBuildEnabled && <CloudBackupRow /)
  assert.match(header, /const CloudBackupDialog = React\.lazy\(\(\) => import\('\.\/CloudBackupDialog'\)\)/)
  assert.match(header, /\{cloudBackupBuildEnabled && advancedToolsDialog === 'cloud-backup' && \(/)
  // Adapter and encryption code is reached only through dynamic import(); nothing in src imports it statically.
  const offenders = []
  const walk = dir => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p)
    else if (/\.tsx?$/.test(e.name) && !p.includes(`${path.sep}cloudStorage${path.sep}`) &&
      /^import (?!type )[^\n]*cloudStorage\/(gatewayAdapter|vault)'/m.test(fs.readFileSync(p, 'utf8'))) offenders.push(p)
    else if (/\.tsx?$/.test(e.name) && p !== path.join(web, 'src/components/Header.tsx') && /^import [^\n]*'\.\/CloudBackupDialog'/m.test(fs.readFileSync(p, 'utf8'))) offenders.push(p)
  } }
  walk(path.join(web, 'src'))
  assert.deepEqual(offenders, [])
})

test('#689 build gate: main/release builds (PROD, GTAR1) never enable Cloud Backup', () => {
  const vite = read('vite.config.ts')
  assert.match(vite, /const isCloudBackupBuild = !isProd\n/)
  assert.match(vite, /__GTAR_CLOUD_BACKUP_BUILD__: JSON\.stringify\(isCloudBackupBuild\),/)
  assert.match(vite, /navigateFallbackDenylist: \[[^\]]*\/\^\\\/cloudbackup-api\\\/\//, 'service worker must not answer the gateway with the app shell')
  assert.match(read('src/utils/cloudBackupSettings.ts'), /VITE_GTAR1_RELEASE === '1'\n\s*\? false/)
})

test('#689 release safety: only GTAR DEV preview binds Cloud Backup; production, root and other Workers never do', () => {
  const pages = JSON.parse(read('wrangler.jsonc'))
  const cloud = node => JSON.stringify(node ?? null).match(/CLOUDBACKUP|cloud-backup|r2_buckets/gi) || []
  assert.deepEqual(cloud({ ...pages, env: undefined }), [], 'root config must stay unbound')
  assert.deepEqual(cloud(pages.env.production), [], 'PROD must not bind Cloud Backup until the owner approves')
  assert.deepEqual(pages.env.preview.services.filter(s => s.binding === 'CLOUDBACKUP_WORKER'), [{ binding: 'CLOUDBACKUP_WORKER', service: 'gtar-cloud-backup-dev' }])
  for (const [name, env] of Object.entries(pages.env)) if (name !== 'preview') assert.deepEqual(cloud(env), [], name)
  for (const f of fs.readdirSync(web).filter(f => /^wrangler.*\.jsonc?$/.test(f) && f !== 'wrangler.jsonc' && f !== 'wrangler.cloud-backup-dev.jsonc')) {
    assert.deepEqual(cloud(JSON.parse(read(f))), [], `${f} must not bind Cloud Backup`)
  }
  const dev = JSON.parse(read('wrangler.cloud-backup-dev.jsonc'))
  assert.equal(dev.name, 'gtar-cloud-backup-dev')
  assert.deepEqual(dev.r2_buckets, [{ binding: 'CLOUDBACKUP_BUCKET', bucket_name: 'gtar-cloud-backup-dev' }])
  const { originAllowed } = require('../workers/cloudBackupWorker.ts')
  assert.equal(originAllowed('https://gtar-web.pages.dev', dev.vars.CLOUDBACKUP_ORIGIN), false, 'PROD origin is never allowed')
  assert.equal(originAllowed('https://dev.gtar-web.pages.dev', dev.vars.CLOUDBACKUP_ORIGIN), true)
  assert.equal(dev.workers_dev, false, 'reachable only through the Pages service binding')
})

test('#689 GTAR1 export carries no Cloud Backup function, Worker or binding', () => {
  const E = require('../scripts/gtar1-export.cjs')
  for (const f of ['web/wrangler.cloud-backup-dev.jsonc', 'web/workers/cloudBackupWorker.ts', 'web/functions/cloudbackup-api/[[path]].ts']) assert.ok(E.isExcluded(f), f)
  const ids = { prod: '11111111-1111-4111-8111-111111111111', dev: '22222222-2222-4222-8222-222222222222' }
  const out = E.patchWrangler(read('wrangler.jsonc'), ids)
  assert.doesNotMatch(out, /CLOUDBACKUP|cloud-backup/i)
})

test('#689 recovery code is never part of a settings backup', () => {
  const { backupSettingsStorageKeys } = require('../src/utils/backupSettings.ts')
  for (const key of [settings.CLOUD_BACKUP_CODE_KEY, settings.CLOUD_BACKUP_KEY]) assert.ok(!backupSettingsStorageKeys().includes(key), key)
})

test('#689 forgetting the recovery code is separate from turning the switch off', () => {
  const s = store({ gtar_cloud_backup: '1', gtar_cloud_backup_code: 'CODE' })
  settings.setCloudBackupEnabled(false, s)
  assert.equal(settings.readRecoveryCode(s), 'CODE')
  const removable = { ...s, removeItem: k => { delete s.data[k] } }
  settings.forgetRecoveryCode(removable)
  assert.equal(settings.readRecoveryCode(s), null)
})
