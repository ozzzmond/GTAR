const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const { setTimeout: sleep } = require('node:timers/promises')
const { git, sha, readiness, deployed } = require('./release_checks.cjs')
const repo = 'ozzzmond/GTAR'
const url = 'https://github.com/' + repo
const owner = 'ozzzmond'
const run = url + '/actions/runs/' + process.env.GITHUB_RUN_ID
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 << 20 }).trim()
function api(path, data, method = 'POST') {
  // 2026-03-10 omits merge_commit_sha from PR detail and list responses.
  const version = !data && path.startsWith('pulls') ? '2022-11-28' : '2026-03-10'
  const args = ['api', 'repos/' + repo + '/' + path, '-H', 'X-GitHub-Api-Version: ' + version]
  if (data) args.push('-X', method, '--input', '-')
  return JSON.parse(execFileSync('gh', args, { input: JSON.stringify(data), encoding: 'utf8' }))
}
const list = (path) => JSON.parse(gh('api', '--paginate', '--slurp', 'repos/' + repo + '/' + path)).flat()
const tip = (branch) => sha(api('git/ref/heads/' + branch).object.sha)
const tag = (name) => git('ls-remote', 'origin', 'refs/tags/' + name, 'refs/tags/' + name + '^{}')
const comment = (issue, body) => api('issues/' + issue + '/comments', { body })
const title = (p) => '[Release V3.4][Phase ' + p.phase + '] ' + p.version
function parse(issue) {
  assert(issue.user.login === owner && !issue.pull_request)
  const plan = JSON.parse(issue.body.split('\n')[0])
  assert.equal(issue.title, title(plan))
  if (plan.phase === 'A') assert.deepEqual(plan, planA(plan.main, plan.dev, plan.baseline))
  else {
    assert(plan.phase === 'B' && Number.isSafeInteger(plan.parent) && plan.parent > 0)
    assert.equal(plan.target, 'v1.0.' + plan.version.split('.')[2])
    sha(plan.before.main)
    sha(plan.before.demo)
    assert(!plan.before.tag && !plan.before.peeled)
  }
  assert.match(plan.version, /^1\.2\.(0|[1-9]\d*)$/)
  sha(plan.main)
  return plan
}
function open(issues, phase) {
  const active = issues.filter((i) => !i.pull_request && /\bPhase [AB]\b/i.test(i.title) && i.state === 'open')
  assert(active.length <= 1, 'Multiple active releases')
  if (!active.length) return
  assert.equal(parse(active[0]).phase, phase, 'Another phase is open')
  return active[0]
}
function complete(issue, comments, identity) {
  const p = parse(issue)
  assert(p.phase === 'A' && issue.state === 'closed' && issue.state_reason === 'completed')
  const last = comments.filter((c) => c.user.login === owner && c.body.startsWith('PHASE_A_SUMMARY')).at(-1)
  assert(
    p.version === identity.version &&
      p.checkpoint === identity.sourceTag &&
      last &&
      last.body.includes('\nSTATUS: COMPLETE\nPROD: ' + identity.version + ' | ' + sha(identity.sha) + ' | ') &&
      last.body.includes('FIELD_QA: PENDING'),
    'No matching completed Phase A',
  )
}
const issues = () => list('issues?state=open&per_page=100')
const comments = (n) => list('issues/' + n + '/comments?per_page=100')
function guard(p, n) {
  const issue = open(issues(), p.phase)
  assert.equal(issue?.number, n, 'Release issue changed')
  assert.deepEqual(parse(issue), p)
  if (p.phase === 'B') {
    assert.equal(tip('main'), p.main)
    complete(api('issues/' + p.parent), comments(p.parent), identity(p, p.main))
  }
}
const identity = (p, commit) => ({ sha: sha(commit), version: p.version, sourceTag: p.checkpoint })
async function wait(check) {
  for (let i = 0; i < 120; i++) {
    const value = await check()
    if (value) return value
    await sleep(15000)
  }
  throw Error('Timed out waiting for technical validation')
}
function green(runs, commit, event) {
  return ['validate.yml', 'codeql.yml'].every((file) => {
    const r = runs.find(
      (r) => r.head_sha === commit && r.event === event && r.path === '.github/workflows/' + file,
    )
    if (!r || r.status !== 'completed') return false
    assert.equal(r.conclusion, 'success', 'Failed ' + file)
    return true
  })
}
const ci = (commit, event, branch = event === 'push' ? 'dev' : '') =>
  wait(() =>
    green(
      api(
        'actions/runs?head_sha=' +
          sha(commit) +
          '&event=' +
          event +
          '&per_page=100' +
          (branch ? '&branch=' + branch : ''),
      ).workflow_runs,
      commit,
      event,
    ),
  )
async function dispatch(file, inputs) {
  const response = api('actions/workflows/' + file + '.yml/dispatches', { ref: 'main', inputs })
  assert(Number.isSafeInteger(response.workflow_run_id))
  return wait(() => {
    const r = api('actions/runs/' + response.workflow_run_id)
    if (r.status !== 'completed') return false
    assert.equal(r.conclusion, 'success', r.html_url)
    return r.html_url
  })
}
const paths = [
  'package.json',
  'package-lock.json',
  'src/types/gtar.ts',
  'functions/lib/authCore.ts',
  'tests/devVersionAndReleaseIdentity.test.cjs',
  'tests/previewBuildIdentity.test.cjs',
]
function replacements(base, from, to) {
  return paths.map((file) => {
    const path = 'web/' + file
    const content = execFileSync('git', ['show', sha(base) + ':' + path], { encoding: 'utf8' })
    assert.equal(content.split(from).length, file === 'package-lock.json' ? 3 : 2, 'Unexpected version in ' + file)
    return { path, mode: '100644', type: 'blob', content: content.replaceAll(from, to) }
  })
}
async function bump(p, n, base, from, to, stage) {
  const branch = 'chore/issue-' + n + '-dev-' + stage
  const pulls = api('pulls?state=all&base=dev&head=' + owner + ':' + branch)
  assert(pulls.length <= 1)
  const change = replacements(base, from, to)
  const tree = api('git/trees', { base_tree: api('git/commits/' + base).tree.sha, tree: change }).sha
  let number = pulls[0]?.number
  const message = 'chore: set DEV ' + to + ' (Refs #' + n + ')'
  if (!number) {
    guard(p, n)
    assert.equal(tip('dev'), base)
    assert.equal(tip('main'), stage === 'bump' ? p.main : base)
    const existing = api('git/matching-refs/heads/' + branch).find((r) => r.ref === 'refs/heads/' + branch)
    if (!existing) {
      const commit = api('git/commits', { message, tree, parents: [base] })
      api('git/refs', { ref: 'refs/heads/' + branch, sha: commit.sha })
    }
    number = api('pulls', {
      title: message,
      head: branch,
      base: 'dev',
      draft: true,
      body: url + '/issues/' + n + '\nDeployment metadata only.',
    }).number
    comment(n, url + '/pull/' + number)
  }
  const pr = () => api('pulls/' + number)
  const request = pr()
  assert(
    request.user.login === owner &&
      request.head.repo?.full_name === repo &&
      request.head.ref === branch &&
      request.base.ref === 'dev' &&
      request.body.includes(url + '/issues/' + n),
    'Only deployment PRs may advance',
  )
  let expected
  const head = sha(request.head.sha)
  const candidate = api('git/commits/' + head)
  assert.equal(candidate.tree.sha, tree)
  assert.deepEqual(
    candidate.parents.map((c) => c.sha),
    [base],
  )
  if (!request.merged) {
    assert.equal(request.state, 'open')
    await ci(head, 'pull_request')
    guard(p, n)
    assert.equal(tip('dev'), base)
    if (request.draft) gh('pr', 'ready', String(number), '--repo', repo)
    await wait(() => pr().mergeable_state === 'clean')
    await ci(head, 'pull_request')
    guard(p, n)
    assert.equal(tip('dev'), base)
    assert.equal(tip('main'), stage === 'bump' ? p.main : base)
    const response = api('pulls/' + number + '/merge', { sha: head, merge_method: 'squash' }, 'PUT')
    assert(response.merged)
    expected = sha(response.sha)
  }
  // GitHub can serve the PR before merged/merge_commit_sha settle; wait for them, never guess.
  const merged = await wait(() => {
    const r = pr()
    if (!r.merged || !r.merge_commit_sha) return false
    const value = sha(r.merge_commit_sha)
    if (expected) assert.equal(value, expected, 'Merge SHA mismatch')
    return value
  })
  const result = api('git/commits/' + merged)
  assert.equal(result.tree.sha, tree)
  assert.deepEqual(
    result.parents.map((c) => c.sha),
    [base],
  )
  await ci(merged, 'push')
  return { merged, link: request.html_url }
}
async function checkpoint(p, n, name, commit) {
  const branch = p.phase === 'A' ? 'dev' : 'main'
  const check = () => {
    guard(p, n)
    assert.equal(tip(branch), commit)
    if (branch === 'dev') assert.equal(tip('main'), p.main)
  }
  check()
  const intent = 'TAG ' + name + ' ' + sha(commit)
  if (!comments(n).some((c) => c.user.login === owner && c.body === intent)) {
    assert(!tag(name), 'Existing tag')
    comment(n, intent)
  }
  if (!tag(name)) {
    check()
    const receipt = await dispatch('release-tag', { tag: name, expected_sha: commit, dry_run: false })
    comment(n, receipt)
  }
  assert(
    tag(name)
      .split('\n')
      .includes(commit + '\trefs/tags/' + name + '^{}'),
    'Missing or conflicting tag',
  )
  git('fetch', 'origin', 'refs/tags/' + name + ':refs/tags/' + name)
}
async function phaseA(p, n) {
  const a = await bump(p, n, p.dev, p.baseline, p.checkpoint.slice(1), 'bump')
  const commit = a.merged
  git('fetch', 'origin', commit)
  const inputs = { expected_sha: commit, dev_tag: p.checkpoint }
  const stable = 'v' + p.version
  assert(!tag(stable))
  if (tip('main') !== commit) {
    await checkpoint(p, n, p.checkpoint, commit)
    const findPreview = () =>
      api('actions/workflows/web-preview.yml/runs?per_page=100').workflow_runs.find(
        (r) =>
          r.display_title === 'Preview ' + p.checkpoint &&
          (r.event === 'push' ? r.head_sha === commit : r.head_sha === p.main),
      )
    const previewReceipt = !findPreview()
      ? await dispatch('web-preview', { tag: p.checkpoint })
      : await wait(() => {
          const preview = findPreview()
          if (preview?.status !== 'completed') return false
          assert.equal(preview.conclusion, 'success')
          return preview.html_url
        })
    comment(n, 'Preview ' + previewReceipt)
    const dry = await dispatch('release', { ...inputs, dry_run: true })
    comment(n, 'Dry run ' + dry)
    await readiness(false, p.main, commit)
    guard(p, n)
    assert(tip('dev') === commit && tip('main') === p.main && !tag(stable))
    comment(n, 'Promotion ' + (await dispatch('release', { ...inputs, dry_run: false })))
  }
  assert.equal(tip('main'), commit)
  assert(tag(p.checkpoint).includes(commit + '\trefs/tags/' + p.checkpoint + '^{}'))
  const live = await deployed(false, 'main', commit, identity(p, commit))
  await ci(commit, 'push', 'main')
  const next = '1.1.' + p.version.split('.')[2] + '-dev.0'
  const b = await bump(p, n, commit, p.checkpoint.slice(1), next, 'baseline')
  guard(p, n)
  assert(tip('main') === commit && tip('dev') === b.merged && !tag(stable))
  assert.equal(await deployed(false, 'main', commit, identity(p, commit)), live)
  const promotion = comments(n).find((c) => c.user.login === owner && c.body.startsWith('Promotion '))
  comment(
    n,
    [
      summary('COMPLETE'),
      'PROD: ' + p.version + ' | ' + commit + ' | ' + live + ' | source ' + p.checkpoint,
      'RUN_AND_CI: ' + (promotion?.body || run) + ' | ' + url + '/commit/' + commit + '/checks',
      'SMOKE_AND_PARITY: ' + run,
      'NEXT_DEV_BASELINE: ' + next + ' | ' + b.merged + ' | ' + a.link + ' ' + b.link,
      'FIELD_QA: PENDING',
      'EXCEPTIONS_AND_BLOCKERS: none',
      'NEXT_ACTION: Independent field QA',
    ].join('\n'),
  )
}
function summary(state) {
  return (
    'PHASE_A_SUMMARY (DATE_ASIA_MANILA: ' +
    new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }) +
    ')\nSTATUS: ' +
    state
  )
}
const target = require('./gtar1.cjs')
function planA(main, dev, baseline) {
  const match = /^1\.1\.(0|[1-9]\d*)-dev\.0$/.exec(baseline)
  assert(match && Number.isSafeInteger(+match[1] + 1), 'Require tagless baseline')
  return {
    phase: 'A',
    main: sha(main),
    dev: sha(dev),
    baseline,
    checkpoint: 'v' + baseline.slice(0, -1) + '1',
    version: '1.2.' + (+match[1] + 1),
  }
}
async function create(phase) {
  const main = tip('main')
  let p
  if (phase === 'A') {
    const dev = tip('dev')
    p = planA(main, dev, JSON.parse(git('show', dev + ':web/package.json')).version)
    git('merge-base', '--is-ancestor', main, dev)
    assert(!tag(p.checkpoint) && !tag('v' + p.version) && !tag('v' + p.baseline))
  } else {
    const candidates = list('issues?state=closed&per_page=100').filter(
      (i) => !i.pull_request && i.title.startsWith('[Release V3.4][Phase A]') && i.user.login === owner,
    )
    const parent = candidates[0]
    const { version, checkpoint } = parse(parent)
    const live = { version, sourceTag: checkpoint, sha: main }
    complete(parent, comments(parent.number), live)
    await deployed(false, 'main', main, live)
    const name = 'v1.0.' + version.split('.')[2]
    const before = target.refs(name)
    assert(!before.tag && !tag('v' + version), 'Existing tag')
    p = { phase, main, version, checkpoint, before, target: name, parent: parent.number }
  }
  assert(!open(issues(), phase) && tip('main') === main)
  if (phase === 'B') complete(api('issues/' + p.parent), comments(p.parent), identity(p, main))
  const body =
    JSON.stringify(p) +
    '\n' +
    (phase === 'A' ? 'Deploy DEV to PROD' : 'Stable na. Release authorized from ' + url + '/issues/' + p.parent) +
    '\n' +
    run
  return api('issues', { title: title(p), body })
}
function authorize(e) {
  assert(
    e.GITHUB_REPOSITORY === repo &&
      e.GITHUB_REF === 'refs/heads/main' &&
      e.GITHUB_ACTOR === owner &&
      e.GITHUB_TRIGGERING_ACTOR === owner &&
      ['A', 'B'].includes(e.PHASE) &&
      e.GH_TOKEN,
    'Owner dispatch on canonical main required',
  )
}
async function main(e) {
  authorize(e)
  assert(['prepare', 'build', 'publish'].includes(e.MODE))
  if (e.MODE === 'prepare') assert.equal(gh('api', 'user', '--jq', '.login'), owner)
  assert.equal(tip('main'), sha(e.GITHUB_SHA))
  const prepare = e.MODE === 'prepare'
  if (!prepare) assert.equal(e.PHASE, 'B')
  const issue = open(issues(), e.PHASE) || (prepare && (await create(e.PHASE)))
  const n = issue.number
  const p = parse(issue)
  guard(p, n)
  if (!prepare) assert.equal(n, Number(e.ISSUE))
  const stable = 'v' + p.version
  const verify = async () => {
    guard(p, n)
    await deployed(false, 'main', p.main, identity(p, p.main))
    assert(
      tag(stable)
        .split('\n')
        .includes(p.main + '\trefs/tags/' + stable + '^{}'),
    )
  }
  try {
    if (p.phase === 'A') await phaseA(p, n)
    else if (prepare) {
      await deployed(false, 'main', p.main, identity(p, p.main))
      await checkpoint(p, n, stable, p.main)
      fs.appendFileSync(e.GITHUB_OUTPUT, 'issue=' + n + '\n')
      return
    } else {
      if (e.MODE !== 'build') await verify()
      await target.publish(p, verify, (body) => comment(n, body))
      if (e.MODE === 'build') return
    }
    guard(p, n)
    if (p.phase === 'B')
      comment(n, 'PHASE_B_SUMMARY COMPLETE | ' + stable + ' @ ' + p.main + ' → ' + p.target + ' | ' + run)
    api('issues/' + n, { state: 'closed', state_reason: 'completed' }, 'PATCH')
  } catch (error) {
    if (e.MODE !== 'build')
      comment(
        n,
        (p.phase === 'A'
          ? [
              summary('BLOCKED'),
              'PROD: ' + p.version + ' | verify current SHA and deployment before recovery',
              'RUN_AND_CI: ' + run,
              'SMOKE_AND_PARITY: incomplete',
              'NEXT_DEV_BASELINE: verify current PR state',
              'FIELD_QA: PENDING',
              'EXCEPTIONS_AND_BLOCKERS: see failed step in run',
            ].join('\n')
          : 'Phase B incomplete') +
          '\nNEXT_ACTION: Inspect refs and deployment evidence before resuming ' +
          run,
      )
    throw error
  }
}
// Called again by child workflows and PowerShell at the write boundary.
async function gate(name, commit, action, expectedMain, expectedDemo) {
  sha(commit)
  const phase = name.startsWith('v1.1.') ? 'A' : 'B'
  const issue = open(issues(), phase)
  const p = parse(issue)
  guard(p, issue.number)
  if (phase === 'A') {
    assert.equal(name, p.checkpoint)
    assert.equal(tip('dev'), commit)
    assert.equal(tip('main'), p.main)
    const [pr] = api('pulls?state=closed&base=dev&head=' + owner + ':chore/issue-' + issue.number + '-dev-bump')
    assert(pr && pr.merged_at && pr.merge_commit_sha === commit)
    await ci(commit, 'push')
    if (action === 'promote') await readiness(false, p.main, commit)
  } else {
    assert.equal(name, 'v' + p.version)
    assert.equal(commit, p.main)
    await deployed(false, 'main', commit, identity(p, commit))
    if (action === 'publish') {
      assert.equal(p.before.main, expectedMain)
      assert.equal(p.before.demo, expectedDemo)
      assert.equal(target.state(p.before, target.refs(p.target)), 'pending')
      const ids = target.databaseIds(JSON.parse(git('show', expectedMain + ':web/wrangler.jsonc')))
      const previous = JSON.parse(git('show', expectedMain + ':web/gtar1-release.json'))
      process.chdir(process.env.GTAR_REPO_PATH)
      assert.equal(git('rev-parse', name + '^{commit}'), commit)
      await readiness(true, previous.sourceSha, commit, { production: ids.prod, preview: ids.dev })
    }
  }
  guard(p, issue.number)
  if (action === 'fallback-tag') {
    assert.equal(gh('api', 'user', '--jq', '.login'), owner)
    assert(!tag(name))
    comment(issue.number, 'TAG ' + name + ' ' + commit)
  }
}
if (require.main === module)
  (process.argv[2] === 'gate' ? gate(...process.argv.slice(3)) : main(process.env)).catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
module.exports = { open, complete, planA, green, authorize, replacements }
