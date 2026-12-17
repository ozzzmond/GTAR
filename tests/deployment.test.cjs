const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { open, complete, planA, authorize, green } = require('../.github/deployment.cjs')
const { state, databaseIds } = require('../.github/gtar1.cjs')
const { schema, validateDatabase, workerVersion } = require('../.github/release_checks.cjs')
const main = 'a'.repeat(40),
  dev = 'c47af38abe3828b5b2578970bdc25614b0b11fbc' // Pinned parent of the six-file #804 squash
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
    if (path === 'issues/43') return JSON.stringify(pending[0])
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
  omitMergeSha = false,
}) {
  const source = fs.readFileSync(__dirname + '/../.github/deployment.cjs', 'utf8')
  const tree = '4dd568498e487742d4e8ff399e7d84895cfb4977', // Actual #804 Git tree
    head = 'd'.repeat(40),
    squash = 'e'.repeat(40),
    base = dev,
    calls = []
  const to = plan.checkpoint.slice(1)
  let reads_ = 0,
    didMerge = false,
    action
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
    if (command === 'git') {
      assert(['show', 'cat-file'].includes(args[0]), 'Expected read-only Git operation')
      return require('node:child_process').execFileSync(command, args, options)
    }
    if (args[1] === 'user') return user.login
    if (args[1] === 'graphql') return JSON.stringify({ data: { repository: { issue: { lastEditedAt: null } } } })
    const path = args.find((a) => a.startsWith('repos/')).slice('repos/ozzzmond/GTAR/'.length)
    calls.push(path)
    if (action && options.input) {
      assert.equal(action, 'fallback-tag')
      assert.equal(path, 'issues/42/comments')
      assert.deepEqual(JSON.parse(options.input), { body: 'TAG ' + plan.checkpoint + ' ' + squash })
      return '{}'
    }
    const version = args[args.indexOf('-H') + 1]
    function prEvidence(fields) {
      if (version === 'X-GitHub-Api-Version: 2026-03-10') delete fields.merge_commit_sha
      else assert.equal(version, 'X-GitHub-Api-Version: 2022-11-28')
      if (omitMergeSha) delete fields.merge_commit_sha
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
      return JSON.stringify({ tree: squashTree === null ? null : { sha: squashTree ?? tree }, parents: [{ sha: squashParent }] })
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
    if (path === 'issues/42') return JSON.stringify(issue)
    if (path.startsWith('issues?state=open')) return JSON.stringify([[issue]])
    if (path.startsWith('git/ref/heads/')) return JSON.stringify({ object: { sha: path.endsWith('main') ? main : action ? squash : base } })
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
        git(cmd, remote, ref) {
          assert.equal(cmd, 'ls-remote')
          return ['dispatch', 'promote'].includes(action) && ref === 'refs/tags/' + plan.checkpoint ? squash + '\t' + ref + '^{}' : ''
        },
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
    gate(requested) {
      action = requested
      return gate(plan.checkpoint, squash, action)
    },
    promote() { return this.gate('promote') },
    squash,
    calls,
  }
}
for (const action of ['tag', 'fallback-tag', 'dispatch', 'promote']) {
  test(action + ' accepts the exact #804 metadata tree and checks push CI', async () => {
    const h = bumpHarness({})
    assert.equal(await h.gate(action), 'GATE_OK ' + action + ' ' + plan.checkpoint + ' ' + h.squash)
    assert(h.calls.some((path) => path.startsWith('actions/runs?head_sha=' + h.squash + '&event=push')))
    assert.equal(h.calls.includes('readiness'), action === 'promote')
    assert.equal(h.calls.includes('issues/42/comments'), action === 'fallback-tag')
    assert(!h.calls.includes('git/trees'))
  })
  test(action + ' rejects an altered or missing tree with exact merge SHA and squash parent', async () => {
    // The #805 tree retains all six #804 changes but includes unrelated controller edits.
    for (const squashTree of ['257701b248fc3a5e226b1cb77058aacc4619540b', null]) {
      const h = bumpHarness({ squashTree })
      await assert.rejects(h.gate(action), /metadata.*tree/i)
      assert(!h.calls.some((path) => path.startsWith('actions/') || path.endsWith('/comments') || path === 'readiness'))
    }
  })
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
  await assert.rejects(
    bumpHarness({ responseSha: undefined, reads: [{ merged: true, merge_commit_sha: 'e'.repeat(40) }] }).run(),
    /Missing squash SHA from merge of PR #804/,
  )
  await assert.rejects(bumpHarness({ responseSha: 'e'.repeat(40), reads: [{ merged: true, merge_commit_sha: null }] }).run(), /Timed out/)
})
test('omitted merge_commit_sha on detail and list never falls back to dev or reaches readiness', async () => {
  const h = bumpHarness({ merged: true, omitMergeSha: true })
  await assert.rejects(h.run(), /Timed out.*merge_commit_sha.*#804/)
  await assert.rejects(h.promote(), /#42.*merge_commit_sha/)
  assert(!h.calls.includes('pulls/804/merge'))
  assert(!h.calls.includes('readiness'))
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
  assert.equal(await h.promote(), 'GATE_OK promote v1.1.18-dev.1 ' + h.squash)
  assert(h.calls.some((path) => path.startsWith('actions/runs?head_sha=' + h.squash + '&event=push')))
  assert(h.calls.includes('readiness'))
  await assert.rejects(bumpHarness({ squashParent: main }).promote(), /Squash parent/)
  for (const evidence of [null, 'bad', dev]) {
    const invalid = bumpHarness({ evidence })
    await assert.rejects(invalid.promote(), { code: 'ERR_ASSERTION' })
    assert(!invalid.calls.includes('readiness'))
  }
})

// Exercise issue creation and recovery with the real coordinator. Every external read and write is in memory.
function phaseAHarness() {
  const source = fs.readFileSync(__dirname + '/../.github/deployment.cjs', 'utf8')
  const checkpoint = 'c'.repeat(40), baseline = 'd'.repeat(40)
  const state = { attempt: '1', posts: 0, sleeps: 0, detail: 0, lag: 0, refs: { main, dev }, writes: [], comments: [], verified: 0 }
  const stages = [
    { number: 804, stage: 'bump', base: dev, head: '1'.repeat(40), merged: checkpoint },
    { number: 805, stage: 'baseline', base: checkpoint, head: '2'.repeat(40), merged: baseline },
  ]
  function execFileSync(command, args, options = {}) {
    if (command === 'git' && state.promoted) {
      assert.equal(args[0], 'show')
      const version = args[1].startsWith(dev) ? plan.baseline : plan.checkpoint.slice(1)
      return args[1].includes('package-lock') ? version + version : version
    }
    assert.equal(command, 'gh')
    if (args[1] === 'user') return user.login
    if (args[1] === 'graphql') {
      assert(args.includes('number=803'))
      return JSON.stringify({ data: { repository: { issue: { lastEditedAt: state.edited ?? null } } } })
    }
    const path = args.find((a) => a.startsWith('repos/')).slice('repos/ozzzmond/GTAR/'.length)
    if (path.startsWith('git/ref/heads/')) return JSON.stringify({ object: { sha: state.refs[path.split('/').pop()] } })
    if (path.startsWith('issues?state=all')) return JSON.stringify(state.issue ? [state.issue] : [])
    if (path.startsWith('issues?')) {
      if (!state.issue || state.lag-- > 0) return '[[]]'
      return JSON.stringify([state.list ?? [state.issue]])
    }
    if (path === 'issues') {
      state.posts++
      state.issue = { ...JSON.parse(options.input), user, number: 803, state: 'open' }
      return JSON.stringify(state.issue)
    }
    if (path === 'issues/803' && options.input) {
      assert.deepEqual(JSON.parse(options.input), { state: 'closed', state_reason: 'completed' })
      assert.match(state.comments.at(-1), /STATUS: COMPLETE/)
      state.issue.state = 'closed'
      return '{}'
    }
    if (path === 'issues/803') {
      if (state.denied) throw Object.assign(Error('Read denied'), { stderr: 'gh: Forbidden (HTTP 403)' })
      if (++state.detail <= state.missing) throw Object.assign(Error('gh api failed'), { stderr: 'gh: Not Found (HTTP 404)' })
      return JSON.stringify(state.readBack ?? state.issue)
    }
    if (path === 'issues/803/comments') {
      state.comments.push(JSON.parse(options.input).body)
      return '{}'
    }
    if (state.promoted) {
      if (path.startsWith('issues/803/comments?')) return '[[]]'
      if (path.startsWith('actions/runs?')) {
        const commit = new URLSearchParams(path.split('?')[1]).get('head_sha')
        return JSON.stringify({ workflow_runs: ['validate', 'codeql'].map((name) => ({
          path: '.github/workflows/' + name + '.yml', head_sha: commit,
          event: 'push', status: 'completed', conclusion: 'success',
        })) })
      }
      if (path === 'git/trees') return JSON.stringify({ sha: 'f'.repeat(40) })
      if (path === 'git/commits/' + dev) return JSON.stringify({ tree: { sha: main } })
      for (const s of stages) {
        const branch = 'chore/issue-803-dev-' + s.stage
        if (path.startsWith('pulls?state=all') && path.endsWith(branch)) return JSON.stringify([{ number: s.number }])
        if (path === 'pulls/' + s.number) return JSON.stringify({
          user, merged: true, state: 'closed', merge_commit_sha: s.merged, html_url: 'pr' + s.number,
          head: { ref: branch, sha: s.head, repo: { full_name: 'ozzzmond/GTAR' } }, base: { ref: 'dev' },
          body: 'https://github.com/ozzzmond/GTAR/issues/803',
        })
        if (path === 'git/commits/' + s.head || path === 'git/commits/' + s.merged)
          return JSON.stringify({ tree: { sha: 'f'.repeat(40) }, parents: [{ sha: s.base }] })
      }
    }
    if (path.startsWith('pulls?state=all')) {
      assert(path.endsWith('ozzzmond:chore/issue-803-dev-bump'))
      if (state.interrupt) throw Error('Interrupted before A1')
      return '[]'
    }
    if (options.input) state.writes.push(path)
    throw Error('Unexpected call ' + path)
  }
  const mock = (id) => {
    if (id === 'node:child_process') return { execFileSync }
    if (id === 'node:timers/promises') return { setTimeout: async () => { assert(++state.sleeps < 10) } }
    if (id === './gtar1.cjs') return {}
    if (id === './release_checks.cjs') return {
      sha: require('../.github/release_checks.cjs').sha,
      deployed(target, branch, commit, live) {
        assert.deepEqual([target, branch, commit, live], [false, 'main', checkpoint, { ...identity, sha: checkpoint }])
        state.verified++
        return 'deployment'
      },
      git(cmd, arg, ref) {
        if (state.promoted && cmd === 'fetch') return
        if (state.promoted && ref === 'refs/tags/' + plan.checkpoint) return checkpoint + '\t' + ref + '^{}'
        if (cmd === 'show') {
          assert.equal(arg, dev + ':web/package.json')
          return JSON.stringify({ version: plan.baseline })
        }
        assert(['merge-base', 'ls-remote'].includes(cmd))
        return ''
      },
    }
    return require(id)
  }
  const simulate = new Function('require', 'module', source + '\nreturn main')(mock, {})
  state.run = () => simulate({
    GITHUB_RUN_ATTEMPT: state.attempt, GITHUB_SHA: state.refs.main, GITHUB_ACTOR: user.login, GITHUB_TRIGGERING_ACTOR: user.login,
    GITHUB_REF: 'refs/heads/main', GITHUB_REPOSITORY: 'ozzzmond/GTAR', GH_TOKEN: 'fixture',
    PHASE: 'A', MODE: 'prepare',
  })
  return state
}
test('Phase A waits for #803 to appear in the open list and resumes without another POST', async () => {
  const h = phaseAHarness()
  h.lag = 2
  h.missing = 1
  h.interrupt = true
  await assert.rejects(h.run(), /Interrupted before A1/)
  assert(h.detail >= 2 && h.sleeps >= 2)
  h.lag = 2
  await assert.rejects(h.run(), /Interrupted before A1/)
  assert.equal(h.posts, 1)
  assert.deepEqual(JSON.parse(h.issue.body.split('\n')[0]), plan)
  assert.deepEqual(h.writes, [])
})
test('persistent list lag or missing detail stops after six reads with one open issue', async () => {
  for (const field of ['lag', 'missing']) {
    const h = phaseAHarness()
    h[field] = Infinity
    await assert.rejects(h.run(), /#803.*6 reads/)
    assert.equal(h.posts, 1)
    assert.equal(h.detail, 6)
    assert.equal(h.sleeps, 5)
    assert.deepEqual(h.writes, [])
    assert.equal(h.issue.state, 'open')
  }
})
test('conflicting release evidence is never retried or adopted', async () => {
  const created = { ...issue, number: 803 }
  for (const input of [
    { list: [created, issue] }, { list: [issue] }, { readBack: issue },
    { readBack: { ...created, user: { login: 'other' } } },
    { readBack: { ...created, title: issue.title + ' (fresh plan)' } },
    { readBack: { ...created, state: 'closed' } },
    { readBack: { ...created, pull_request: {} } },
    { readBack: { ...created, body: JSON.stringify({ ...plan, dev: main }) } },
    { readBack: { ...created, body: '{' } },
  ]) {
    const h = Object.assign(phaseAHarness(), input)
    await assert.rejects(h.run(), /Multiple active|Expected release|owner-created|exact release title|no longer open|pins changed|JSON/)
    assert.equal(h.sleeps, 0)
    assert.equal(h.posts, 1)
    assert.deepEqual(h.writes, [])
  }
})
test('an interrupted Phase A cannot rebase its plan on moved main or dev', async () => {
  for (const branch of ['main', 'dev']) {
    const h = phaseAHarness()
    h.issue = { ...issue, number: 803 }
    h.refs[branch] = 'f'.repeat(40)
    await assert.rejects(h.run(), /pinned .*#803/)
    assert.equal(h.posts, 0)
    assert.deepEqual(h.writes, [])
    assert.equal(h.issue.body, issue.body)
  }
})
test('resuming cannot adopt a rewritten first line even when both REST reads and current refs agree', async () => {
  const h = phaseAHarness()
  h.issue = { ...issue, number: 803 }
  h.edited = '2026-12-17T00:00:00Z'
  h.interrupt = true
  await assert.rejects(h.run(), /edited.*#803/i)
  assert.equal(h.posts, 0)
  assert.deepEqual(h.writes, [])
})
test('after promotion and baseline merge, resume verifies both squash commits and live PROD before A6 and closure', async () => {
  const h = phaseAHarness()
  h.issue = { ...issue, number: 803 }
  h.promoted = true
  h.refs = { main: 'c'.repeat(40), dev: 'd'.repeat(40) }
  await h.run()
  assert.equal(h.verified, 2)
  assert.equal(h.posts, 0)
  assert.deepEqual(h.writes, [])
  assert.equal(h.issue.state, 'closed')
  assert.equal(h.issue.body, issue.body)
  assert.match(h.comments[0], /NEXT_DEV_BASELINE: 1\.1\.19-dev\.0 .*pr804 pr805/)
})
test('read permission errors are not treated as propagation delay', async () => {
  const h = phaseAHarness()
  h.denied = true
  await assert.rejects(h.run(), /Read denied/)
  assert.equal(h.sleeps, 0)
  assert.equal(h.posts, 1)
  assert.deepEqual(h.writes, [])
})
test('a workflow retry with no visible issue cannot create a second release', async () => {
  const h = phaseAHarness()
  h.attempt = '2'
  await assert.rejects(h.run(), /retry.*no visible/i)
  assert.equal(h.posts, 0)
})
