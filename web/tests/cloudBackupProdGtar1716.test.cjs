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
const json = rel => JSON.parse(read(rel))
const { handleCloudBackup, originAllowed } = require('../workers/cloudBackupWorker.ts')
const E = require('../scripts/gtar1-export.cjs')

const WORKERS = {
  'wrangler.cloud-backup-dev.jsonc': ['gtar-cloud-backup-dev', '7161'],
  'wrangler.cloud-backup-prod.jsonc': ['gtar-cloud-backup-prod', '7162'],
  'wrangler.cloud-backup-gtar1-prod.jsonc': ['gtar1-cloud-backup-prod', '7163'],
}
const cloudRefs = node => JSON.stringify(node ?? null).match(/CLOUDBACKUP|cloud-backup|r2_buckets/gi) || []
const cloudServices = env => (env?.services || []).filter(s => s.binding === 'CLOUDBACKUP_WORKER')
const ids = { prod: '11111111-1111-4111-8111-111111111111', dev: '22222222-2222-4222-8222-222222222222' }

test('#716 one Worker and private bucket per environment, never public, rate limited', () => {
  const files = fs.readdirSync(web).filter(f => /^wrangler.*\.jsonc?$/.test(f) && cloudRefs(json(f)).length && f !== 'wrangler.jsonc')
  assert.deepEqual(files.sort(), Object.keys(WORKERS).sort(), 'no other config may touch Cloud Backup')
  const namespaces = new Set()
  for (const [file, [name, ns]] of Object.entries(WORKERS)) {
    const c = json(file)
    assert.equal(c.name, name)
    assert.equal(c.main, 'workers/cloudBackupWorker.ts')
    assert.equal(c.workers_dev, false, `${file}: reachable only through the Pages service binding`)
    assert.equal(c.preview_urls, false, file)
    assert.deepEqual(c.r2_buckets, [{ binding: 'CLOUDBACKUP_BUCKET', bucket_name: name }], `${file}: bucket named after its Worker`)
    assert.equal(c.account_id, undefined, `${file}: account comes from the operator's login, never the repo`)
    assert.equal(c.vars.CLOUDBACKUP_MODE, 'enabled')
    assert.equal(c.ratelimits.length, 1)
    assert.equal(c.ratelimits[0].name, 'CLOUDBACKUP_LIMITER')
    assert.equal(c.ratelimits[0].namespace_id, ns)
    namespaces.add(ns)
  }
  assert.equal(namespaces.size, 3, 'rate limit namespaces are unique')
})

test('#716 each Worker accepts only its own origin', () => {
  const origins = Object.fromEntries(Object.entries(WORKERS).map(([f, [name]]) => [name, json(f).vars.CLOUDBACKUP_ORIGIN]))
  assert.equal(origins['gtar-cloud-backup-prod'], 'https://gtar-web.pages.dev')
  assert.equal(origins['gtar1-cloud-backup-prod'], 'https://gtar1.pages.dev')
  const cases = {
    'https://gtar-web.pages.dev': 'gtar-cloud-backup-prod',
    'https://dev.gtar-web.pages.dev': 'gtar-cloud-backup-dev',
    'https://b1200e66.gtar-web.pages.dev': 'gtar-cloud-backup-dev',
    'https://gtar1.pages.dev': 'gtar1-cloud-backup-prod',
    'https://demo.gtar1.pages.dev': null,
    'https://abc123.gtar1.pages.dev': null,
  }
  for (const [origin, owner] of Object.entries(cases)) {
    for (const [name, allowed] of Object.entries(origins)) assert.equal(originAllowed(origin, allowed), name === owner, `${origin} on ${name}`)
  }
})

test('#716 GTAR Pages: PROD binds only the PROD Worker, previews only DEV, root nothing', () => {
  const pages = json('wrangler.jsonc')
  assert.deepEqual(cloudRefs({ ...pages, env: undefined }), [])
  assert.deepEqual(cloudServices(pages.env.production), [{ binding: 'CLOUDBACKUP_WORKER', service: 'gtar-cloud-backup-prod' }])
  assert.deepEqual(cloudServices(pages.env.preview), [{ binding: 'CLOUDBACKUP_WORKER', service: 'gtar-cloud-backup-dev' }])
  assert.equal(Object.keys(pages.env).sort().join(), 'preview,production')
  assert.doesNotMatch(JSON.stringify(pages), /gtar1-cloud-backup/)
})

test('#716 GTAR1 export: Production binds only GTAR1 Worker; Demo and root unbound; no GTAR resource', () => {
  const out = JSON.parse(E.patchWrangler(read('wrangler.jsonc'), ids))
  assert.deepEqual(cloudServices(out.env.production), [{ binding: 'CLOUDBACKUP_WORKER', service: 'gtar1-cloud-backup-prod' }])
  assert.deepEqual(cloudRefs(out.env.preview), [], 'Demo never gets a cloud backend')
  assert.deepEqual(cloudRefs({ ...out, env: undefined }), [])
  assert.doesNotMatch(JSON.stringify(out), /gtar-cloud-backup/)
  const leaky = json('wrangler.jsonc')
  leaky.vars = { LEAK: 'gtar-cloud-backup-dev' }
  assert.throws(() => E.patchWrangler(JSON.stringify(leaky), ids), /gtar-cloud-backup/)
  // The gateway function ships (answers DISABLED where unbound); Worker source and configs stay in GTAR.
  assert.equal(E.isExcluded('web/functions/cloudbackup-api/[[path]].ts'), false)
  for (const f of ['web/workers/cloudBackupWorker.ts', ...Object.keys(WORKERS).map(f => `web/${f}`)]) assert.ok(E.isExcluded(f), f)
})

test('#716 Worker rate limit: per client IP, 429 before any bucket work; /status is never limited', async () => {
  const calls = []
  let allow = true
  const touched = []
  const bucket = new Proxy({}, { get: (_, k) => (...a) => { touched.push(k); return k === 'list' ? Promise.resolve({ objects: [], truncated: false }) : Promise.resolve(null) } })
  const env = {
    CLOUDBACKUP_MODE: 'enabled', CLOUDBACKUP_ORIGIN: 'https://gtar-web.pages.dev', CLOUDBACKUP_BUCKET: bucket,
    CLOUDBACKUP_LIMITER: { limit: async o => { calls.push(o.key); return { success: allow } } },
  }
  const req = (p, ip) => new Request(`https://w.test${p}`, { headers: { 'X-GTAR-Vault': 'a'.repeat(64), ...(ip ? { 'CF-Connecting-IP': ip } : {}) } })
  assert.equal((await handleCloudBackup(req('/status', '1.2.3.4'), env)).status, 200)
  assert.deepEqual(calls, [])
  assert.equal((await handleCloudBackup(req('/backups', '1.2.3.4'), env)).status, 200)
  allow = false
  const limited = await handleCloudBackup(req('/backups', '1.2.3.4'), env)
  assert.equal(limited.status, 429)
  assert.equal(limited.headers.get('Cache-Control'), 'no-store')
  assert.deepEqual(await limited.json(), { error: 'RATE_LIMITED' })
  const before = touched.length
  await handleCloudBackup(req('/shares/x'), env)
  assert.equal(touched.length, before, 'no bucket call once limited')
  assert.deepEqual(calls, ['1.2.3.4', '1.2.3.4', 'unknown'])
})

test('#716 GTAR1 Demo: inert "Not set up" row with no cloud code, settings or request', () => {
  const row = read('src/components/CloudBackupRow.tsx')
  const placeholder = row.slice(row.indexOf('export const CloudBackupPlaceholderRow'))
  assert.ok(placeholder.length > 100)
  assert.match(placeholder, /Not set up/)
  assert.match(placeholder, /aria-checked=\{false\}/)
  assert.match(placeholder, /\n\s*disabled\n/)
  assert.doesNotMatch(placeholder, /onClick|import\(|useCloudBackupEnabled|setCloudBackupEnabled|fetch/)
  const header = read('src/components/Header.tsx')
  assert.match(header, /\{cloudBackupDemoPlaceholder && <CloudBackupPlaceholderRow rowClass=\{popoverItem\} \/>\}/)
  // The dialog is gated on the real build flag, which is false in the Demo.
  assert.match(header, /\{cloudBackupBuildEnabled && advancedToolsDialog === 'cloud-backup' && \(/)
  const settings = require('../src/utils/cloudBackupSettings.ts')
  assert.equal(settings.cloudBackupDemoPlaceholder, false, 'GTAR builds never show the placeholder')
})
