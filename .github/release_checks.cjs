const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { DatabaseSync } = require('node:sqlite')
const { readD1Migrations, migrationCheckpoint } = require('./prod_controller.cjs')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 << 20 }).trim()
const sha = (value) => {
  assert.match(value, /^[a-f0-9]{40}$/)
  return value
}
const schemaSQL =
  "SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations' ORDER BY type,name"
function schema(names, read) {
  const db = new DatabaseSync(':memory:')
  try {
    for (const name of names) db.exec(read(name))
    return db.prepare(schemaSQL).all()
  } finally {
    db.close()
  }
}
function validateDatabase(names, ledger, expected, actual) {
  assert(names.length && ledger.every((r, i) => Number.isSafeInteger(r.id) && r.id > (ledger[i - 1]?.id || 0)))
  assert.deepEqual(
    ledger.map((r) => r.name),
    names,
    'D1 ledger mismatch',
  )
  const normalize = (rows) => rows.map(({ type, name, sql }) => [type, name, sql.trim()])
  assert.deepEqual(normalize(actual), normalize(expected), 'D1 schema mismatch')
}
function migrations(previous, source) {
  git('merge-base', '--is-ancestor', sha(previous), sha(source))
  const diff = git('diff', '--no-renames', '--name-status', previous, source, '--', 'web/migrations')
  assert(
    !diff || diff.split('\n').every((line) => line.startsWith('A\t')),
    'Applied migration modified or removed',
  )
  return migrationCheckpoint('.', source, source)
}
function cloud(target) {
  const prefix = target ? 'GTAR1_' : ''
  const account = process.env[prefix + 'CF_ACCOUNT_ID']
  const token = process.env[prefix + 'CF_PAGES_READ_TOKEN']
  assert(token && /^[a-f0-9]{32}$/.test(account), 'Missing Cloudflare credentials')
  assert.equal(account === '8d9e57696be510ae60658bbea6c0d7e5', target, 'Wrong Cloudflare account')
  return async (path, sql) => {
    const response = await fetch('https://api.cloudflare.com/client/v4/accounts/' + account + '/' + path, {
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      ...(sql ? { method: 'POST', body: JSON.stringify({ sql }) } : {}),
    })
    assert(response.ok, 'Cloudflare read denied or unavailable')
    const data = await response.json()
    assert(data.success && !data.errors.length)
    if (!sql) return data.result
    const [row] = data.result
    assert(data.result.length === 1 && row.success && row.meta.rows_written === 0 && row.meta.changed_db === false)
    return row.results
  }
}
function workerVersion(deployments, expected) {
  const versions = deployments.deployments[0].versions
  assert(
    expected && versions.length === 1 && versions[0].percentage === 100 && versions[0].version_id === expected,
    'Unverified Worker version or split traffic',
  )
}
async function readiness(target, previous, source, ids = {}) {
  const read = cloud(target)
  const prefix = target ? 'GTAR1_' : ''
  const name = target ? 'gtar1' : 'gtar-web'
  const project = await read('pages/projects/' + name)
  assert(
    project.name === name &&
      project.production_branch === 'main' &&
      project.source.type === 'github' &&
      project.source.config.owner === 'ozzzmond' &&
      project.source.config.repo_name === (target ? 'GTAR1' : 'GTAR') &&
      project.source.config.production_deployments_enabled === true,
  )
  const { names, id } = migrations(previous, source)
  if (target)
    assert(ids.production && ids.preview && ids.production !== ids.preview && !Object.values(ids).includes(id))
  const expected = schema(names, (file) => git('show', source + ':web/migrations/' + file))
  for (const [env, db] of Object.entries(target ? ids : { production: id })) {
    assert(db && project.deployment_configs[env].d1_databases.DB.id === db)
    await checkDatabase(read, prefix, db, names, expected)
  }
  const pins = workerPins(prefix, source)
  for (const [kind, binding] of workers)
    await checkWorker(read, target, source, project, pins, kind, binding)
}
async function checkDatabase(read, prefix, db, names, expected) {
  const ledger = await readD1Migrations(
    process.env[prefix + 'CF_ACCOUNT_ID'],
    db,
    process.env[prefix + 'CF_PAGES_READ_TOKEN'],
  )
  validateDatabase(names, ledger, expected, await read('d1/database/' + db + '/query', schemaSQL))
}
function workerPins(prefix, source) {
  // Pins pair the tested source tree with the exact deployed Worker versions.
  const pins = JSON.parse(process.env[prefix + 'WORKER_PINS'] || '{}')
  assert.equal(pins.tree, git('rev-parse', source + ':web/workers'), 'Worker source changed')
  return pins
}
const workers = [
  ['band-sync', 'BANDSYNC_WORKER'],
  ['cloud-backup', 'CLOUDBACKUP_WORKER'],
  ['stage-cast2', 'CAST2_HUB'],
]
async function checkWorker(read, target, source, project, pins, kind, binding) {
  const prod = project.deployment_configs.production
  const worker = (target ? 'gtar1' : 'gtar') + '-' + kind + '-prod'
  const path = 'workers/scripts/' + worker
  workerVersion(await read(path + '/deployments'), pins[worker])
  const settings = await read(path + '/settings')
  const config = JSON.parse(
    git('show', source + ':web/wrangler.' + kind + '-' + (target ? 'gtar1-' : '') + 'prod.jsonc'),
  )
  assert.equal(config.name, worker)
  // Band Sync ships disabled in Wrangler. Production uses reviewed runtime overrides (#651, #669).
  const vars = config.vars
  if (kind === 'band-sync') {
    assert.equal(vars.BANDSYNC_MODE, 'disabled')
    assert.equal(vars.BANDSYNC_ORIGIN, undefined)
    vars.BANDSYNC_MODE = 'reviewed-v1'
    vars.BANDSYNC_ORIGIN = target ? 'https://gtar1.pages.dev' : 'https://gtar-web.pages.dev'
  }
  for (const [key, value] of Object.entries(vars)) {
    assert(
      settings.bindings.some((b) => b.name === key && b.text === value),
      'Worker mode/origin mismatch: ' + key,
    )
  }
  for (const b of config.durable_objects?.bindings || []) {
    assert(settings.bindings.some((x) => x.name === b.name && x.class_name === b.class_name && x.namespace_id))
  }
  for (const b of config.r2_buckets || []) {
    assert(settings.bindings.some((x) => x.name === b.binding && x.bucket_name === b.bucket_name))
  }
  if (kind === 'stage-cast2')
    assert.equal(
      prod.durable_object_namespaces[binding].namespace_id,
      settings.bindings.find((x) => x.class_name === 'StageCast2Hub').namespace_id,
    )
  else assert.equal(prod.services[binding].service, worker)
  if (target)
    assert(
      !project.deployment_configs.preview.services?.[binding] &&
        !project.deployment_configs.preview.durable_object_namespaces?.[binding],
    )
}
async function runtime(origin, identity) {
  const response = await fetch(origin + '/release.json', { redirect: 'error', signal: AbortSignal.timeout(20000) })
  assert(response.ok)
  const live = await response.json()
  for (const field of ['version', 'sourceTag', 'sha']) assert.equal(live[field], identity[field])
}
async function deployed(target, branch, commit, identity) {
  const read = cloud(target)
  const name = target ? 'gtar1' : 'gtar-web'
  const path = 'pages/projects/' + name
  const project = await read(path)
  const demo = branch === 'demo'
  const origin = 'https://' + (demo ? 'demo.' : '') + name + '.pages.dev'
  const deployment = demo
    ? (await read(path + '/deployments?env=preview')).find((d) => d.aliases?.includes(origin))
    : project.canonical_deployment
  assert(
    project.name === name &&
      project.source.config.owner === 'ozzzmond' &&
      project.source.config.repo_name === (target ? 'GTAR1' : 'GTAR') &&
      deployment?.id &&
      deployment.deployment_trigger.type === 'github:push' &&
      deployment.is_skipped === false &&
      deployment.deployment_trigger.metadata.commit_dirty === false &&
      deployment.latest_stage.name === 'deploy' &&
      deployment.project_id === project.id &&
      deployment.latest_stage.status === 'success' &&
      deployment.environment === (demo ? 'preview' : 'production') &&
      deployment.deployment_trigger.metadata.branch === branch &&
      deployment.deployment_trigger.metadata.commit_hash === sha(commit) &&
      new RegExp('^https://[a-z0-9-]+[.]' + name + '[.]pages[.]dev$').test(deployment.url),
    'Deployment unverified: ' + origin,
  )
  if (!demo) await Promise.all([origin, deployment.url].map((url) => runtime(url, identity)))
  else {
    const html = await Promise.all(
      [origin, deployment.url].map(async (url) => {
        const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20000) })
        assert(r.ok)
        return r.text()
      }),
    )
    assert(html[0].includes('<script') && html[0] === html[1])
  }
  return [deployment.id, deployment.url, origin].join(' ')
}
module.exports = { git, sha, schema, validateDatabase, migrations, workerVersion, readiness, deployed,
  cloud, checkDatabase, workerPins, workers, checkWorker }
