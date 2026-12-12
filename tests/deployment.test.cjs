const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { open, complete, planA, authorize, green } = require('../.github/deployment.cjs')
const { state, databaseIds } = require('../.github/gtar1.cjs')
const { schema, validateDatabase, workerVersion } = require('../.github/release_checks.cjs')
const main = 'a'.repeat(40),
  dev = 'b'.repeat(40)
const plan = planA(main, dev, '1.1.18-dev.0')
const user = { login: 'ozzzmond' }
const issue = {
  user,
  number: 42,
  title: '[Release V3.4][Phase A] 1.2.19',
  state: 'open',
  body: JSON.stringify(plan),
}
const closed = { ...issue, state: 'closed', state_reason: 'completed' }
const identity = { version: plan.version, sourceTag: plan.checkpoint, sha: dev }
const receipt = {
  user,
  body: 'PHASE_A_SUMMARY\nSTATUS: COMPLETE\nPROD: 1.2.19 | ' + dev + ' | deployment\nFIELD_QA: PENDING',
}
test('resume one phase, reject duplicates, conflict and legacy open Phase A', () => {
  assert.equal(open([issue], 'A'), issue)
  assert.throws(() => open([issue, issue], 'A'))
  assert.throws(() => open([issue], 'B'))
  assert.throws(() => open([{ ...issue, title: '[Release V3.3.1][Phase A] PROD' }], 'B'))
  assert.equal(open([closed], 'B'), undefined)
})
test('Phase B requires completed exact live Phase A and latest successful summary', () => {
  complete(closed, [receipt], identity)
  assert.throws(() => complete({ ...closed, state_reason: 'not_planned' }, [receipt], identity))
  assert.throws(() => complete(closed, [receipt, { user, body: 'PHASE_A_SUMMARY BLOCKED' }], identity))
  assert.throws(() => complete(closed, [], identity))
  assert.throws(() => complete(closed, [receipt], { ...identity, sha: main }))
  assert.throws(() => complete(closed, [receipt], { ...identity, version: '1.2.20' }))
})
test('missing permission, short SHA and invalid baseline fail closed', () => {
  assert.throws(() =>
    authorize({
      GITHUB_ACTOR: user.login,
      PHASE: 'A',
      GITHUB_TRIGGERING_ACTOR: user.login,
      GITHUB_REPOSITORY: 'ozzzmond/GTAR',
      GITHUB_REF: 'refs/heads/main',
    }),
  )
  assert.throws(() => planA('a', dev, plan.baseline))
  assert.throws(() => planA(main, dev, '1.1.18-dev.1'))
  assert.equal(plan.checkpoint, 'v1.1.18-dev.1')
})
test('CI requires both workflows at same event and exact commit', () => {
  const runs = ['validate', 'codeql'].map((name) => ({
    path: '.github/workflows/' + name + '.yml',
    head_sha: dev,
    event: 'push',
    status: 'completed',
    conclusion: 'success',
  }))
  assert(green(runs, dev, 'push'))
  assert(!green(runs, main, 'push'))
  runs[1].conclusion = 'failure'
  assert.throws(() => green(runs, dev, 'push'))
})
test('partial refs block, complete publication enters verification only', () => {
  const before = { main, demo: main }
  assert.equal(state(before, before), 'pending')
  assert.throws(() => state(before, { main: dev, demo: main, tag: dev }))
  assert.throws(() => state(before, { ...before, tag: dev }))
  assert.equal(state(before, { main: dev, demo: dev, tag: main, peeled: dev }), 'published')
})
test('applied migration retry checks actual schema and complete ledger', () => {
  const dir = __dirname + '/../web/migrations/'
  const names = fs.readdirSync(dir).sort()
  const rows = schema(names, (name) => fs.readFileSync(dir + name, 'utf8'))
  const ledger = names.map((name, i) => ({ id: i + 1, name }))
  validateDatabase(names, ledger, rows, rows)
  assert.throws(() => validateDatabase(names, ledger.slice(1), rows, rows))
  assert.throws(() => validateDatabase(names, ledger, rows, rows.slice(1)))
  assert.throws(() =>
    databaseIds({
      name: 'gtar1',
      env: {
        production: { d1_databases: [{ database_id: 'x' }] },
        preview: { d1_databases: [{ database_id: 'x' }] },
      },
    }),
  )
})
test('Worker traffic and deployed version must match', () => {
  const data = { deployments: [{ versions: [{ version_id: 'v1', percentage: 100 }] }] }
  workerVersion(data, 'v1')
  assert.throws(() => workerVersion(data, 'v2'))
  data.deployments[0].versions[0].percentage = 90
  assert.throws(() => workerVersion(data, 'v1'))
})
test('atomic push checks advertised old heads and absent target tag', () => {
  const { pushGuard } = require('../.github/gtar1.cjs')
  const { spawnSync } = require('node:child_process')
  const object = 'c'.repeat(40)
  const hook = pushGuard({ main, demo: main }, dev, 'v1.0.19', object)
  const refs = ['main', 'demo'].map((branch) => 'ref ' + dev + ' refs/heads/' + branch + ' ' + main)
  refs.push('tag ' + object + ' refs/tags/v1.0.19 ' + '0'.repeat(40))
  const run = (lines) => spawnSync('sh', ['-c', hook], { input: lines.join('\n') + '\n' }).status
  assert.equal(run(refs), 0)
  assert.notEqual(run(refs.slice(1)), 0)
  assert.notEqual(run(refs.map((r) => r.replace(main, dev))), 0)
  assert.notEqual(run(refs.map((r) => r.replace('0'.repeat(40), object))), 0)
  assert.throws(() => pushGuard({ main, demo: main }, dev, 'v1.0.019', object))
})
test('offline Phase B dispatch creates one linked issue, then resumes the same tag intent after interruption', async () => {
  // Load the real coordinator with in-memory GitHub, Git and Cloudflare boundaries.
  const source = fs.readFileSync(__dirname + '/../.github/deployment.cjs', 'utf8')
  const pending = [],
    log = [],
    writes = []
  let tagged = false,
    deny = true
  function execFileSync(command, args, options = {}) {
    assert.equal(command, 'gh')
    if (args[1] === 'user') return user.login
    const path = args.find((a) => a.startsWith('repos/')).slice('repos/ozzzmond/GTAR/'.length)
    if (path.startsWith('git/ref/heads/main')) return JSON.stringify({ object: { sha: dev } })
    if (path.startsWith('issues?state=open')) return JSON.stringify([pending])
    if (path.startsWith('issues?state=closed')) return JSON.stringify([[closed]])
    if (path === 'issues/42') return JSON.stringify(closed)
    if (path.startsWith('issues/42/comments?')) return JSON.stringify([[receipt]])
    if (path.startsWith('issues/43/comments?')) return JSON.stringify([log])
    const input = options.input && JSON.parse(options.input)
    if (path === 'issues') {
      assert(input.body.includes('/issues/42'))
      pending.push({ ...input, state: 'open', user, number: 43 })
      return JSON.stringify(pending[0])
    }
    if (path === 'issues/43/comments') {
      log.push({ ...input, user })
      return '{}'
    }
    if (path === 'actions/workflows/release-tag.yml/dispatches') {
      assert.equal(input.inputs.expected_sha, dev)
      assert.equal(input.inputs.tag, 'v1.2.19')
      if (deny) throw Error('denied')
      tagged = true
      return '{"workflow_run_id":7}'
    }
    if (path === 'actions/runs/7') return '{"status":"completed","conclusion":"success","html_url":"run7"}'
    throw Error('Unexpected call ' + path)
  }
  const mock = (id) => {
    if (id === 'node:child_process') return { execFileSync }
    if (id === 'node:fs') return { appendFileSync: (_, text) => writes.push(text) }
    if (id === './gtar1.cjs') return { refs: () => ({ main, demo: main, tag: null, peeled: null }) }
    if (id === './release_checks.cjs')
      return {
        sha: require('../.github/release_checks.cjs').sha,
        deployed: async (target, branch, commit, live) => assert.deepEqual(live, identity),
        git: (cmd) => {
          assert(['fetch', 'ls-remote'].includes(cmd))
          return tagged ? dev + '\trefs/tags/v1.2.19^{}' : ''
        },
      }
    return require(id)
  }
  const simulate = new Function('require', 'module', source + '\nreturn main')(mock, {})
  const env = {
    GITHUB_SHA: dev,
    GITHUB_ACTOR: user.login,
    GITHUB_TRIGGERING_ACTOR: user.login,
    GITHUB_REF: 'refs/heads/main',
    GITHUB_REPOSITORY: 'ozzzmond/GTAR',
    GH_TOKEN: 'fixture',
    PHASE: 'B',
    MODE: 'prepare',
  }
  pending.push(issue)
  await assert.rejects(simulate(env))
  assert.deepEqual(pending, [issue])
  pending.pop()
  await assert.rejects(simulate(env), /denied/)
  assert.equal(pending.length, 1)
  deny = false
  await simulate(env)
  assert.equal(pending.length, 1)
  assert.deepEqual(writes, ['issue=43\n'])
})
