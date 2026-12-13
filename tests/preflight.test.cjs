const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { credential, inspect, report, infrastructure } = require('../.github/preflight.cjs')
const { git, migrations, schema } = require('../.github/release_checks.cjs')
process.chdir(__dirname + '/..')
const source = git('rev-parse', 'HEAD')

function fixture(t, env, fetcher) {
  const old = process.env
  process.env = { ...old, ...env }
  t.after(() => { process.env = old })
  t.mock.method(global, 'fetch', fetcher)
}

test('manual only, guarded environment access, no deployment or write permission', () => {
  const yaml = fs.readFileSync(__dirname + '/../.github/workflows/infrastructure-preflight.yml', 'utf8')
  assert.match(yaml, /on:\n  workflow_dispatch:\npermissions:/)
  assert.match(yaml, /github.ref == 'refs\/heads\/main'.*github.actor == 'ozzzmond'.*github.triggering_actor == 'ozzzmond'/)
  assert.match(yaml, /deployment: false/)
  assert.match(yaml, /persist-credentials: false/)
  assert.doesNotMatch(yaml, /: write|workflow run|git push|deployment\.cjs/)
})

test('read authentication cannot establish write permission and errors are redacted', async (t) => {
  const lines = []
  fixture(t, { ISSUE_TOKEN: 'private-fixture', GITHUB_SHA: source }, async (url, options) => {
    assert.equal(options.method, undefined)
    assert.equal(options.redirect, 'error')
    if (url.includes('issues')) throw Error(options.headers.Authorization)
    return Response.json({ ref: 'refs/heads/main', object: { sha: source } })
  })
  await credential(report(lines), 'ISSUE_TOKEN', ['issues'])
  assert.deepEqual(lines, [
    'PASS ISSUE_TOKEN authentication and main read',
    'FAIL ISSUE_TOKEN read issues',
    'UNVERIFIED ISSUE_TOKEN write permissions',
  ])
})

test('non-main execution fails before any network request', async (t) => {
  fixture(t, {
    GITHUB_SHA: source, GITHUB_REF: 'refs/heads/dev', GITHUB_REPOSITORY_ID: '1357802899',
    GITHUB_ACTOR: 'ozzzmond', GITHUB_TRIGGERING_ACTOR: 'ozzzmond', GITHUB_REPOSITORY: 'ozzzmond/GTAR',
  }, () => assert.fail())
  await assert.rejects(inspect('gtar-production', report([])), /refs\/heads\/dev/)
  assert.equal(fetch.mock.callCount(), 0)
})

test('GTAR1 checks pinned config, demo ancestry and rejects absent Cloudflare access', async (t) => {
  const lines = []
  const db = (id) => ({ d1_databases: [{ binding: 'DB', database_id: id }] })
  const config = { name: 'gtar1', ...db('prod'), env: { production: db('prod'), preview: db('dev') } }
  fixture(t, {
    GITHUB_SHA: source, GITHUB_REF: 'refs/heads/main', GITHUB_REPOSITORY_ID: '1357802899',
    GITHUB_ACTOR: 'ozzzmond', GITHUB_TRIGGERING_ACTOR: 'ozzzmond', GITHUB_REPOSITORY: 'ozzzmond/GTAR',
    ISSUE_TOKEN: 'fixture', GTAR1_PUSH_TOKEN: 'fixture', GTAR1_CF_PAGES_READ_TOKEN: '',
  }, async (url) => {
    if (url.endsWith('main')) return Response.json({ ref: 'refs/heads/main', object: { sha: source } })
    if (url.endsWith('demo')) return Response.json({ object: { sha: source } })
    if (url.endsWith('wrangler.jsonc?ref=' + source)) return Response.json({ content: Buffer.from(JSON.stringify(config)).toString('base64') })
    return Response.json(url.includes('actions') ? { workflow_runs: [] } : [])
  })
  await inspect('gtar1-publication', report(lines))
  assert(lines.includes('PASS GTAR1 committed database configuration'))
  assert(lines.includes('PASS GTAR1 demo fast-forward ancestry'))
  assert(lines.includes('FAIL Account ID and credential configuration'))
  assert(lines.includes('UNVERIFIED preview D1 ledger and schema'))
})

test('disabled production builds do not suppress D1 checks, only fixed SELECTs reach D1', async (t) => {
  const { id, names } = migrations(source, source)
  const expected = schema(names, (name) => git('show', source + ':web/migrations/' + name))
  const queries = []
  let changed = false
  fixture(t, { CF_ACCOUNT_ID: 'a'.repeat(32), CF_PAGES_READ_TOKEN: 'fixture', WORKER_PINS: '{}' }, async (url, options) => {
    const result = (data) => Response.json({ success: true, errors: [], result: data })
    if (url.endsWith('/pages/projects/gtar-web')) return result({
      id: 'project', name: 'gtar-web', production_branch: 'main',
      source: { type: 'github', config: { owner: 'ozzzmond', repo_name: 'GTAR', production_branch: 'main', production_deployments_enabled: false } },
      deployment_configs: { production: { d1_databases: { DB: { id } } } },
    })
    assert(url.endsWith('/d1/database/' + id + '/query'))
    const { sql } = JSON.parse(options.body)
    queries.push(sql)
    const results = sql.includes('sqlite_schema') ? expected : names.map((name, i) => ({ id: i + 1, name }))
    return result([{ success: true, results, meta: { rows_written: 0, changed_db: changed } }])
  })
  const lines = []
  await infrastructure(report(lines), false, source)
  assert(lines.includes('FAIL Automatic production builds'))
  assert(lines.includes('PASS production D1 ledger and schema'))
  assert(lines.includes('FAIL Worker source pin'))
  assert.equal(queries.length, 2)
  for (const sql of queries) assert.match(sql, /^SELECT [^;]+$/)
  changed = true
  await infrastructure(report(lines), false, source)
  assert(lines.includes('FAIL production D1 ledger and schema'))
})

test('standalone controller inspection has no dependency on a tag, candidate or issue', async (t) => {
  const lines = []
  const api = []
  fixture(t, {
    GITHUB_SHA: source, GITHUB_REF: 'refs/heads/main', GITHUB_REPOSITORY_ID: '1357802899',
    GITHUB_ACTOR: 'ozzzmond', GITHUB_TRIGGERING_ACTOR: 'ozzzmond', GITHUB_REPOSITORY: 'ozzzmond/GTAR',
    RELEASE_TOKEN: 'fixture', CF_PAGES_READ_TOKEN: '',
  }, async (url, options) => {
    api.push([url, options.method])
    if (url.endsWith('/user')) return Response.json({ login: 'other' })
    if (url.includes('/git/ref/heads/')) return Response.json({ ref: 'refs/heads/main', object: { sha: source } })
    if (url.includes('/actions/workflows/')) return Response.json({
      path: '.github/workflows/' + url.split('/').pop(),
      state: url.endsWith('/release.yml') ? 'disabled_manually' : 'active',
    })
    return Response.json(url.includes('actions/runs') ? { workflow_runs: [] } : [])
  })
  await inspect('gtar-deployment', report(lines))
  assert(lines.includes('FAIL RELEASE_TOKEN owner identity'))
  assert(lines.includes('FAIL release installed and active'))
  assert(lines.includes('PASS gtar1-release installed and active'))
  assert(lines.includes('PASS Controller modules load'))
  assert(api.every(([url, method]) => !method && !/tags|dispatches|issues\/\d/.test(url)))
})

for (const target of [false, true]) test('Band Sync production settings, service and pin for ' + (target ? 'GTAR1' : 'GTAR'), async () => {
  const { checkWorker } = require('../.github/release_checks.cjs')
  const suffix = target ? 'gtar1-prod' : 'prod'
  const config = JSON.parse(git('show', source + ':web/wrangler.band-sync-' + suffix + '.jsonc'))
  const pins = { [config.name]: 'pinned' }
  const service = { service: config.name }
  const project = { deployment_configs: { production: { services: { BANDSYNC_WORKER: service } }, preview: {} } }
  const mode = { name: 'BANDSYNC_MODE', text: 'reviewed-v1' }
  const expected = target ? 'https://gtar1.pages.dev' : 'https://gtar-web.pages.dev'
  const origin = { name: 'BANDSYNC_ORIGIN', text: expected }
  const settings = { bindings: [
    mode, origin,
    ...config.durable_objects.bindings.map((b) => ({ ...b, namespace_id: 'fixture' })),
  ] }
  const read = async (path) => path.endsWith('/settings') ? settings :
    { deployments: [{ versions: [{ percentage: 100, version_id: 'pinned' }] }] }
  const verify = () => checkWorker(read, target, source, project, pins, 'band-sync', 'BANDSYNC_WORKER')
  await verify()
  mode.text = 'disabled'
  await assert.rejects(verify, /BANDSYNC_MODE/)
  mode.text = 'reviewed-v1'
  origin.text = target ? 'https://gtar-web.pages.dev' : 'https://gtar1.pages.dev'
  await assert.rejects(verify, /BANDSYNC_ORIGIN/)
  origin.text = expected
  service.service = 'wrong'
  await assert.rejects(verify)
  service.service = config.name
  pins[config.name] = 'stale'
  await assert.rejects(verify)
})
