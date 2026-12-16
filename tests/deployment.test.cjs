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
// Drives the real bump() against in-memory GitHub boundaries; no network, no sleeping.
function bumpHarness({
  merged,
  responseSha,
  reads,
  headParent = dev,
  squashParent = dev,
  squashTree,
  evidence = 'e'.repeat(40),
}) {
  const source = fs.readFileSync(__dirname + '/../.github/deployment.cjs', 'utf8')
  const tree = 'c'.repeat(40),
    head = 'd'.repeat(40),
    squash = 'e'.repeat(40),
    base = dev,
    calls = []
  const to = plan.checkpoint.slice(1)
  let reads_ = 0,
    didMerge = false,
    promoting = false
  const pull = (extra) => ({
    number: 804,
    user,
    state: 'open',
    draft: false,
    merged: false,
    mergeable_state: 'clean',
    html_url: 'pr804',
    body: 'https://github.com/ozzzmond/GTAR/issues/42',
    head: { sha: head, ref: 'chore/issue-42-dev-bump', repo: { full_name: 'ozzzmond/GTAR' } },
    base: { ref: 'dev' },
    ...extra,
  })
  function execFileSync(command, args, options = {}) {
    if (command === 'git') return args[1].includes('package-lock') ? plan.baseline + plan.baseline : plan.baseline
    const path = args.find((a) => a.startsWith('repos/')).slice('repos/ozzzmond/GTAR/'.length)
    calls.push(path)
    const version = args[args.indexOf('-H') + 1]
    function prEvidence(fields) {
      if (version === 'X-GitHub-Api-Version: 2026-03-10') delete fields.merge_commit_sha
      else assert.equal(version, 'X-GitHub-Api-Version: 2022-11-28')
      return fields
    }
    if (path.startsWith('pulls?state=closed')) {
      return JSON.stringify([prEvidence({ merged_at: '2026-05-01T00:00:00Z', merge_commit_sha: evidence })])
    }
    if (path.startsWith('pulls?state=all')) return JSON.stringify([{ number: 804 }])
    if (path === 'git/trees') return JSON.stringify({ sha: tree })
    if (path === 'git/commits/' + base) return JSON.stringify({ tree: { sha: 'f'.repeat(40) } })
    if (path === 'git/commits/' + head) return JSON.stringify({ tree: { sha: tree }, parents: [{ sha: headParent }] })
    if (path === 'git/commits/' + squash)
      return JSON.stringify({ tree: { sha: squashTree ?? tree }, parents: [{ sha: squashParent }] })
    if (path === 'pulls/804') {
      if (merged)
        return JSON.stringify(prEvidence(pull({ state: 'closed', merged: true, merge_commit_sha: evidence })))
      if (!didMerge) return JSON.stringify(pull())
      const r = reads[Math.min(reads_++, reads.length - 1)]
      return JSON.stringify(prEvidence(pull({ state: 'closed', ...r })))
    }
    if (path === 'pulls/804/merge') {
      assert(!merged, 'merge replayed')
      didMerge = true
      return JSON.stringify({ merged: true, sha: responseSha })
    }
    if (path.startsWith('issues?state=open')) return JSON.stringify([[issue]])
    if (path.startsWith('git/ref/heads/')) return JSON.stringify({ object: { sha: path.endsWith('main') ? main : promoting ? squash : base } })
    if (path.startsWith('actions/runs?')) {
      const s = /head_sha=(\w+)&event=(\w+)/.exec(path)
      return JSON.stringify({
        workflow_runs: ['validate', 'codeql'].map((n) => ({
          path: '.github/workflows/' + n + '.yml',
          head_sha: s[1],
          event: s[2],
          status: 'completed',
          conclusion: 'success',
        })),
      })
    }
    throw Error('Unexpected call ' + path)
  }
  const mock = (id) => {
    if (id === 'node:child_process') return { execFileSync }
    if (id === 'node:timers/promises') return { setTimeout: async () => {} }
    if (id === './gtar1.cjs') return {}
    if (id === './release_checks.cjs')
      return {
        sha: require('../.github/release_checks.cjs').sha,
        git() {},
        readiness(...args) {
          assert.deepEqual(args, [false, main, squash])
          calls.push('readiness')
        },
      }
    return require(id)
  }
  const { bump, gate } = new Function('require', 'module', source + '\nreturn { bump, gate }')(mock, {})
  return {
    run: () => bump(plan, 42, base, plan.baseline, to, 'bump'),
    promote() {
      promoting = true
      return gate(plan.checkpoint, squash, 'promote')
    },
    squash,
    calls,
  }
}
test('normal squash confirms the response against PR detail and checks push CI', async () => {
  const squash = 'e'.repeat(40)
  const h = bumpHarness({ responseSha: squash, reads: [{ merged: true, merge_commit_sha: squash }] })
  assert.equal((await h.run()).merged, squash)
  assert(h.calls.some((path) => path.startsWith('actions/runs?head_sha=' + squash + '&event=push')))
})
test('bump uses merge response SHA when the post-merge PR read is stale', async () => {
  const squash = 'e'.repeat(40)
  const h = bumpHarness({
    responseSha: squash,
    reads: [{ merged: false, merge_commit_sha: null }, { merged: true, merge_commit_sha: null }, { merged: true, merge_commit_sha: squash }],
  })
  assert.equal((await h.run()).merged, squash)
})
test('bump fails closed on missing or conflicting merge SHA evidence', async () => {
  const other = '1'.repeat(40)
  await assert.rejects(
    bumpHarness({ responseSha: 'e'.repeat(40), reads: [{ merged: true, merge_commit_sha: other }] }).run(),
    /Merge SHA mismatch/,
  )
  await assert.rejects(bumpHarness({ responseSha: undefined, reads: [{ merged: true, merge_commit_sha: 'e'.repeat(40) }] }).run())
  await assert.rejects(bumpHarness({ responseSha: 'e'.repeat(40), reads: [{ merged: true, merge_commit_sha: null }] }).run(), /Timed out/)
})
test('bump re-entry on an already merged PR recognizes the squash commit without replaying the merge', async () => {
  const h = bumpHarness({ merged: true })
  assert.equal((await h.run()).merged, h.squash)
  assert(!h.calls.includes('pulls/804/merge'))
  await assert.rejects(bumpHarness({ merged: true, headParent: main }).run())
})

test('recovery rejects absent or malformed PR evidence and incorrect squash parent or tree', async () => {
  await assert.rejects(bumpHarness({ merged: true, evidence: null }).run(), /Timed out/)
  for (const invalid of [{ evidence: 'bad' }, { squashParent: main }, { squashTree: main }]) {
    await assert.rejects(bumpHarness({ merged: true, ...invalid }).run(), { code: 'ERR_ASSERTION' })
  }
})
test('promotion requires the closed PR merge SHA to match the checkpoint before push CI and readiness', async () => {
  const h = bumpHarness({})
  await h.promote()
  assert(h.calls.some((path) => path.startsWith('actions/runs?head_sha=' + h.squash + '&event=push')))
  assert(h.calls.includes('readiness'))
  for (const evidence of [null, 'bad', dev]) {
    const invalid = bumpHarness({ evidence })
    await assert.rejects(invalid.promote(), { code: 'ERR_ASSERTION' })
    assert(!invalid.calls.includes('readiness'))
  }
})
