const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { git, sha, readiness, deployed } = require('./release_checks.cjs')
const exporter = require('../web/scripts/gtar1-export.cjs')
function pushGuard(before, commit, tag, object) {
  assert.match(tag, /^v1\.0\.(0|[1-9]\d*)$/)
  return `#!/bin/sh
count=0
while read local_ref local_sha remote_ref remote_sha; do
  case "$remote_ref" in
    refs/heads/main) test "$remote_sha:$local_sha" = "${sha(before.main)}:${sha(commit)}" || exit 1 ;;
    refs/heads/demo) test "$remote_sha:$local_sha" = "${sha(before.demo)}:${commit}" || exit 1 ;;
    refs/tags/${tag}) test "$remote_sha:$local_sha" = "${'0'.repeat(40)}:${sha(object)}" || exit 1 ;;
    *) exit 1 ;;
  esac
  count=$((count+1))
done
test "$count" = 3
`
}
async function publicCI(commit) {
  for (let i = 0; i < 60; i++) {
    const r = await fetch(
      'https://api.github.com/repos/ozzzmond/GTAR1/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=' +
        sha(commit),
      {
        headers: { Authorization: 'Bearer ' + process.env.GTAR1_PUSH_TOKEN },
        redirect: 'error',
        signal: AbortSignal.timeout(20000),
      },
    )
    assert(r.ok, 'GTAR1 Actions read unavailable')
    const latest = (await r.json()).workflow_runs[0]
    if (latest?.status === 'completed') {
      assert(latest.head_sha === commit && latest.conclusion === 'success', 'GTAR1 CI failed')
      return latest.html_url
    }
    await new Promise((resolve) => setTimeout(resolve, 15000))
  }
  throw Error('GTAR1 CI pending')
}
const remote = 'https://github.com/ozzzmond/GTAR1.git'
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gtar1-'))
function refs(tag) {
  const lines = git(
    '-C',
    os.tmpdir(),
    'ls-remote',
    remote,
    'refs/heads/main',
    'refs/heads/demo',
    'refs/tags/' + tag,
    'refs/tags/' + tag + '^{}',
  )
  const values = Object.fromEntries(lines.split('\n').map((line) => line.split('\t').reverse()))
  return {
    main: sha(values['refs/heads/main']),
    demo: sha(values['refs/heads/demo']),
    tag: values['refs/tags/' + tag] || null,
    peeled: values['refs/tags/' + tag + '^{}'] || null,
  }
}
function state(before, after) {
  if (!after.tag && !after.peeled && before.main === after.main && before.demo === after.demo) return 'pending'
  if (after.tag && after.main === after.demo && after.main === after.peeled && after.main !== before.main)
    return 'published'
  throw Error('Stale or partial GTAR1 refs, reconcile without rewriting')
}
function databaseIds(config) {
  const db = (env) => config.env[env].d1_databases[0].database_id
  const prod = db('production'),
    dev = db('preview')
  assert(prod !== dev && config.name === 'gtar1' && config.d1_databases[0].database_id === prod)
  return { prod, dev }
}
function snapshot(p, dir) {
  const dest = (...args) => git('-C', dir, ...args)
  const source = 'v' + p.version
  const result = exporter.plan('.', source, p.main)
  assert.equal(result.gtar1Tag, p.target)
  exporter.verifyReleaseAuthorization('ozzzmond:phase-b-release:' + source + ':' + p.main, source, p.main)
  const previous = JSON.parse(dest('show', sha(p.before.main) + ':web/gtar1-release.json'))
  assert.equal(exporter.mapSourceTag(previous.sourceTag).version, previous.version)
  assert(Number(previous.version.split('.')[2]) < Number(result.version.split('.')[2]))
  assert.equal(git('rev-parse', previous.sourceTag + '^{commit}'), sha(previous.sourceSha))
  dest('merge-base', '--is-ancestor', sha(p.before.demo), p.before.main)
  const ids = databaseIds(JSON.parse(dest('show', p.before.main + ':web/wrangler.jsonc')))
  const owned = dest('ls-tree', '-r', '--name-only', p.before.main)
    .split('\n')
    .filter(
      (f) =>
        /^(README.md|LICENSE(.md)?|AGENTS.md|CLAUDE.md|CONTRIBUTING.md|SECURITY.md|web\/README.md|web\/scripts\/run-tests.cjs)$/.test(
          f,
        ) ||
        f.startsWith('.github/') ||
        f.startsWith('web/tests/'),
    )
  const out = temp()
  exporter.writeSnapshot('.', out, result, ids)
  dest('read-tree', '--empty')
  fs.cpSync(out, dir, { recursive: true })
  dest('checkout', p.before.main, '--', ...owned)
  dest('add', '-A')
  assert(
    !dest('status', '--porcelain', '--ignored')
      .split('\n')
      .some((l) => l.startsWith('!!')),
  )
  assert(
    !dest('diff', '--cached', '--no-renames', '--name-only', '--diff-filter=D', p.before.main),
    'Destination deletion',
  )
  assert(!dest('diff', '--cached', p.before.main, '--', ...owned))
  assert(
    !dest('ls-files')
      .split('\n')
      .some((f) => exporter.isExcluded(f) && !owned.includes(f)),
  )
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'web/gtar1-release.json'))), {
    version: result.version,
    sourceSha: p.main,
    sourceTag: source,
    gtar1Tag: p.target,
  })
  return { tree: sha(dest('write-tree')), previous: previous.sourceSha, ids, result }
}
async function publish(p, guard, record) {
  const dir = temp()
  const dest = (...args) => git('-C', dir, ...args)
  const start = refs(p.target)
  const status = state(p.before, start)
  git('-C', os.tmpdir(), 'clone', '--no-checkout', remote, dir)
  const { tree, previous, ids, result } = snapshot(p, dir)
  if (process.env.MODE === 'build') {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'tree=' + tree + '\ndir=' + dir + '\n')
    return
  }
  assert.equal(tree, sha(process.env.VALIDATED_TREE))
  const verify = async () => {
    await readiness(true, previous, p.main, { production: ids.prod, preview: ids.dev })
    await guard()
  }
  await verify()
  let commit = start.main
  if (status === 'pending') {
    assert(process.env.GTAR1_PUSH_TOKEN, 'Missing publication permission')
    dest('config', 'user.name', 'GTAR release')
    dest('config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com')
    commit = sha(
      dest('commit-tree', tree, '-p', p.before.main, '-m', 'Release ' + p.target + ' from ' + result.sourceTag),
    )
    dest('tag', '-a', p.target, commit, '-m', result.annotation)
    record('Publishing ' + commit + ' tree ' + tree)
    await guard()
    assert.deepEqual(refs(p.target), start)
    const ask = path.join(temp(), 'askpass')
    fs.writeFileSync(
      ask,
      '#!/bin/sh\ncase "$1" in *Username*) echo x-access-token;; *) printf "%s\\n" "$GTAR1_PUSH_TOKEN";; esac\n',
      { mode: 0o700 },
    )
    const hooks = temp()
    fs.writeFileSync(
      path.join(hooks, 'pre-push'),
      pushGuard(p.before, commit, p.target, dest('rev-parse', 'refs/tags/' + p.target)),
      { mode: 0o700 },
    )
    try {
      execFileSync(
        'git',
        [
          '-C',
          dir,
          '-c',
          'core.hooksPath=' + hooks,
          '-c',
          'push.followTags=false',
          'push',
          '--atomic',
          'origin',
          commit + ':refs/heads/main',
          commit + ':refs/heads/demo',
          'refs/tags/' + p.target,
        ],
        { env: { ...process.env, GIT_ASKPASS: ask, GIT_TERMINAL_PROMPT: '0' } },
      )
    } catch {
      const current = refs(p.target)
      record('Push response uncertain. Remote heads and tag ' + JSON.stringify(current))
      assert(current.main === commit && state(p.before, current) === 'published', 'GTAR1 push failed')
    }
  }
  const check = () => {
    const current = refs(p.target)
    assert.equal(state(p.before, current), 'published')
    assert.equal(current.main, commit)
    assert.equal(dest('rev-parse', 'refs/tags/' + p.target), current.tag)
    assert.equal(dest('cat-file', '-t', 'refs/tags/' + p.target), 'tag')
    assert.equal(dest('for-each-ref', '--format=%(contents)', 'refs/tags/' + p.target), result.annotation)
    assert.equal(dest('show', '-s', '--format=%T %P', commit), tree + ' ' + p.before.main)
  }
  check()
  record('Git published ' + commit + ' | Pages verification pending')
  const proof = (branch) =>
    deployed(true, branch, commit, { version: result.version, sha: p.main, sourceTag: result.sourceTag })
  const proofs = await Promise.allSettled(
    ['main', 'demo'].map(async (branch) => {
      for (let i = 0; i < 40; i++) {
        try {
          return branch + ' ' + (await proof(branch))
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 15000))
        }
      }
      throw Error(branch + ' unverified')
    }),
  )
  record(proofs.map((r) => r.value || r.reason.message).join('\n'))
  assert(
    proofs.every((r) => r.status === 'fulfilled'),
    'Partial Cloudflare deployment',
  )
  record('GTAR1 CI ' + (await publicCI(commit)))
  await guard()
  await Promise.all(['main', 'demo'].map(proof))
  check()
}
module.exports = { pushGuard, refs, state, snapshot, publish, databaseIds }
