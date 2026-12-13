const assert = require('node:assert/strict')
const fs = require('node:fs')
const checks = require('./release_checks.cjs')
const { git, sha } = checks
const { runtimeContract } = require('./prod_controller.cjs')
const { databaseIds } = require('./gtar1.cjs')
const repository = require('./release_repository.cjs')

// Only fixed check labels leave this process. Even assertion messages can contain API data.
function report(lines) {
  return async (label, probe) => {
    if (!probe) {
      lines.push('UNVERIFIED ' + label)
      return
    }
    try {
      const result = await probe()
      lines.push('PASS ' + label)
      return result ?? true
    } catch {
      lines.push('FAIL ' + label)
    }
  }
}

function github(token, repo) {
  return async (path) => {
    assert(token)
    const response = await fetch('https://api.github.com/' + (path === 'user' ? path : 'repos/ozzzmond/' + repo + '/' + path), {
      headers: { Authorization: 'Bearer ' + token },
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    })
    assert(response.ok)
    return response.json()
  }
}

async function credential(check, key, paths) {
  const target = key === 'GTAR1_PUSH_TOKEN'
  const read = github(process.env[key], target ? 'GTAR1' : 'GTAR')
  const main = await check(key + ' authentication and main read', async () => {
    const ref = await read('git/ref/heads/main')
    assert.equal(ref.ref, 'refs/heads/main')
    const commit = sha(ref.object.sha)
    if (!target) assert.equal(commit, process.env.GITHUB_SHA)
    return commit
  })
  for (const path of paths) {
    await check(key + ' read ' + path, async () => {
      const result = await read(path + '?per_page=1')
      assert(Array.isArray(path === 'actions/runs' ? result.workflow_runs : result))
    })
  }
  await check(key + ' write permissions')
  return main
}

async function infrastructure(check, target, source, ids) {
  const prefix = target ? 'GTAR1_' : ''
  const name = target ? 'gtar1' : 'gtar-web'
  const read = await check('Account ID and credential configuration', () => checks.cloud(target))
  if (target) await check('Separate Cloudflare accounts', () => {
    assert.match(process.env.CF_ACCOUNT_ID, /^[a-f0-9]{32}$/)
    assert.notEqual(process.env.CF_ACCOUNT_ID, process.env.GTAR1_CF_ACCOUNT_ID)
  })
  const project = await check('Pages authentication and account project', read && (async () => {
    const p = await read('pages/projects/' + name)
    assert(p.id && p.name === name && p.production_branch === 'main' && p.source.type === 'github')
    assert.equal(p.source.config.owner, repository.owner)
    if (!target) assert.equal(p.source.config.production_branch, 'main')
    assert.equal(p.source.config.repo_name, target ? 'GTAR1' : 'GTAR')
    return p
  }))
  await check('Automatic production builds', project && (() => {
    assert.equal(project.source.config.production_deployments_enabled, true)
  }))
  const inventory = await check('Committed migrations and schema', () => {
    const { names, id } = checks.migrations(source, source)
    const expected = checks.schema(names, (file) => git('show', source + ':web/migrations/' + file))
    return { names, id, expected }
  })
  for (const env of target ? ['production', 'preview'] : ['production']) {
    const db = await check(env + ' Pages DB binding', project && inventory && (!target || ids) && (() => {
      const id = target ? ids[env] : inventory.id
      assert.match(id, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/)
      if (target) assert.notEqual(id, inventory.id)
      assert.equal(project.deployment_configs[env].d1_databases.DB.id, id)
      return id
    }))
    await check(env + ' D1 ledger and schema', db && (() =>
      checks.checkDatabase(read, prefix, db, inventory.names, inventory.expected)))
  }
  const pins = await check('Worker source pin', () => checks.workerPins(prefix, source))
  for (const [kind, binding] of checks.workers) {
    await check(kind + ' version, traffic and bindings', project && pins && (() =>
      checks.checkWorker(read, target, source, project, pins, kind, binding)))
  }
}

async function inspect(environment, check) {
  const source = sha(process.env.GITHUB_SHA)
  assert.equal(process.env.GITHUB_REPOSITORY_ID, String(repository.id))
  assert.equal(process.env.GITHUB_REPOSITORY, 'ozzzmond/GTAR')
  assert.equal(process.env.GITHUB_ACTOR, repository.owner)
  assert.equal(process.env.GITHUB_TRIGGERING_ACTOR, repository.owner)
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main')
  assert.equal(git('rev-parse', 'HEAD'), source)
  if (environment === 'gtar-production') {
    await credential(check, 'PROD_PUSH_TOKEN', [])
  } else if (environment === 'gtar-deployment') {
    await credential(check, 'RELEASE_TOKEN', ['issues', 'pulls', 'actions/runs'])
    const read = github(process.env.RELEASE_TOKEN, 'GTAR')
    await check('RELEASE_TOKEN owner identity', async () => {
      assert.equal((await read('user')).login, repository.owner)
    })
    const dev = await check('Current dev ref', async () => {
      const ref = await read('git/ref/heads/dev')
      const commit = sha(ref.object.sha)
      assert.equal(commit, git('rev-parse', 'origin/dev'))
      return commit
    })
    await check('Main and dev runtime contracts', dev && (() => {
      assert(runtimeContract('.', source) && runtimeContract('.', dev))
    }))
    await check('Main ancestor of dev', dev && (() => git('merge-base', '--is-ancestor', source, dev)))
    for (const workflow of ['gtar1-release', 'release-tag', 'release', 'web-preview', 'infrastructure-preflight']) {
      await check(workflow + ' installed and active', async () => {
        const path = '.github/workflows/' + workflow + '.yml'
        git('cat-file', '-e', source + ':' + path)
        const result = await read('actions/workflows/' + workflow + '.yml')
        assert(result.path === path && result.state === 'active')
      })
    }
    await check('Controller modules load', () => require('./deployment.cjs'))
    await infrastructure(check, false, source)
  } else {
    assert.equal(environment, 'gtar1-publication')
    await credential(check, 'ISSUE_TOKEN', ['issues'])
    const main = await credential(check, 'GTAR1_PUSH_TOKEN', ['actions/runs'])
    const read = github(process.env.GTAR1_PUSH_TOKEN, 'GTAR1')
    await check('GTAR1 demo fast-forward ancestry', main && (async () => {
      const demo = sha((await read('git/ref/heads/demo')).object.sha)
      if (demo !== main) assert.equal((await read('compare/' + demo + '...' + main)).status, 'ahead')
    }))
    const ids = await check('GTAR1 committed database configuration', main && (async () => {
      const file = await read('contents/web/wrangler.jsonc?ref=' + main)
      const config = JSON.parse(Buffer.from(file.content, 'base64').toString())
      const { prod, dev } = databaseIds(config)
      for (const section of [config, config.env.production, config.env.preview])
        assert(section.d1_databases.length === 1 && section.d1_databases[0].binding === 'DB')
      return { production: prod, preview: dev }
    }))
    await infrastructure(check, true, source, ids)
  }
}

async function run() {
  const lines = []
  await inspect(process.argv[2], report(lines)).catch(() => lines.push('FAIL trusted runtime or controller'))
  const summary = lines.map((line) => '- ' + line).join('\n') + '\n'
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary)
  console.log(summary)
  if (lines.some((line) => line.startsWith('FAIL '))) process.exitCode = 1
}
if (require.main === module) run().catch(() => { process.exitCode = 1 })
module.exports = { report, credential, infrastructure, inspect }
