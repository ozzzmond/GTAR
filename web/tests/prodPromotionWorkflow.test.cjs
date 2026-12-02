const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { readSource } = require('./helpers/sourceText.cjs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync, spawnSync } = require('node:child_process')
const root = path.resolve(__dirname, '../..')
const C = require('../../.github/prod_controller.cjs')
const { parseDevTag, inspectCheckpoint } = require('../../.github/release_metadata.cjs')
const { resolveReleaseIdentity, CANONICAL_REPOSITORY } = require('../../.github/release_identity.cjs')
const yaml = readSource(path.join(root, '.github/workflows/release.yml'))
function fixture(t, tag = 'v1.0.108-dev.11') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gtar-prod-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const repo = path.join(dir, 'work'); fs.mkdirSync(repo)
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: 'pipe' }).trim()
  const put = (file, data) => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), data) }
  git('init'); git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.com')
  for (const file of ['release_metadata.cjs', 'release_identity.cjs', 'release_repository.cjs']) put(`.github/${file}`, fs.readFileSync(path.join(root, '.github', file)))
  put('web/package.json', '{"version":"1.1.62"}')
  put('web/vite.config.ts', 'resolveReleaseIdentity')
  put('web/src/types/gtar.ts', 'typeof __GTAR_PROD_VERSION__')
  git('add', '.'); git('commit', '-m', 'baseline controller'); git('tag', 'v1.1.62')
  const mainSha = git('rev-parse', 'HEAD')
  git('branch', 'main', mainSha)
  put('web/package.json', JSON.stringify({ version: tag.slice(1) }))
  put('web/package-lock.json', JSON.stringify({ version: tag.slice(1), packages: { '': { version: tag.slice(1) } } }))
  put('web/src/types/gtar.ts', `export const GTAR_DEV_VERSION = '${tag.slice(1)}';\ntypeof __GTAR_PROD_VERSION__`)
  put('web/functions/lib/authCore.ts', `// GTAR Server-Authoritative Account & Access Control (${tag})`)
  git('add', '.'); git('commit', '-m', 'checkpoint'); git('tag', tag)
  const sha = git('rev-parse', 'HEAD')
  git('branch', 'dev', sha)
  const remote = path.join(dir, 'remote.git'); git('init', '--bare', remote)
  git('remote', 'add', 'origin', remote); git('push', 'origin', 'main', 'dev', '--tags')
  const plan = () => C.plan(repo, tag, sha, 'refs/heads/main', mainSha)
  return { repo, git, put, tag, sha, mainSha, plan, remote }
}
const protectedEnv = () => ({ name: 'gtar-production', can_admins_bypass: false, protection_rules: [{ type: 'required_reviewers', prevent_self_review: false, reviewers: [{ type: 'User', reviewer: { type: 'User', login: 'ozzzmond', id: 17817198 } }] }], deployment_branch_policy: { custom_branch_policies: true, protected_branches: false } })
const policies = { branch_policies: [{ name: 'main', type: 'branch' }] }
const project = () => ({ id: 'project-id', name: 'gtar-web', production_branch: 'main', source: { type: 'github', config: { owner: 'ozzzmond', repo_name: 'GTAR', production_branch: 'main', production_deployments_enabled: true } }, canonical_deployment: { id: 'deployment-id' } })
const deployment = sha => ({ id: 'deployment-id', project_id: 'project-id', project_name: 'gtar-web', environment: 'production', source: { type: 'github', config: { owner: 'ozzzmond', repo_name: 'GTAR' } }, deployment_trigger: { type: 'github:push', metadata: { branch: 'main', commit_hash: sha, commit_dirty: false } }, created_on: '2026-10-04T01:01:00Z', is_skipped: false, latest_stage: { name: 'deploy', status: 'success' } })
test('shared parser retains version policy, safe arithmetic, suffix rejection', () => {
  assert.equal(parseDevTag('v1.0.108-dev.10').prodTag, 'v1.1.118')
  assert.throws(() => parseDevTag('v1.0.108-dev.10a'), /Invalid canonical DEV/)
  for (const t of ['v1.0.0108-dev.1', 'v1.0.108-dev.00', 'v1.0.9007199254740991-dev.1', 'v1.0.108-dev.1\n']) assert.throws(() => parseDevTag(t))
})
test('valid exact-source plan is read-only and ignores legacy tags', t => {
  const f = fixture(t); f.git('tag', 'app-v1.1.999'); f.git('tag', 'web-v1.1.999')
  const before = f.git('show-ref'); const p = f.plan()
  assert.equal(p.prodTag, 'v1.1.119'); assert.equal(p.baseline, 'v1.1.62')
  assert.equal(before, f.git('show-ref')); assert.equal(f.git('status', '--porcelain'), '')
  f.put('web/package.json', '{}'); assert.equal(inspectCheckpoint(f.repo, f.tag).sha, f.sha)
})
test('each checkpoint metadata field fails closed', t => {
  for (const file of ['web/package.json', 'web/package-lock.json', 'web/src/types/gtar.ts', 'web/functions/lib/authCore.ts']) {
    const f = fixture(t); const body = fs.readFileSync(path.join(f.repo, file), 'utf8').replaceAll(f.tag.slice(1), '1.0.108-dev.10')
    f.put(file, body); f.git('add', '.'); f.git('commit', '-m', 'mismatch'); const bad = f.git('rev-parse', 'HEAD')
    // Disposable test tag only; no production refs ever involved.
    f.git('tag', 'v1.0.108-dev.12', bad)
    assert.throws(() => inspectCheckpoint(f.repo, 'v1.0.108-dev.12'), /metadata mismatch/)
  }
})
test('exact tag, full SHA, dispatch context, dev drift, suffix/latest and collisions fail closed', t => {
  const f = fixture(t)
  for (const sha of ['', 'deadbee', 'A'.repeat(40), 'a'.repeat(40)]) assert.throws(() => C.plan(f.repo, f.tag, sha, 'refs/heads/main', f.mainSha))
  assert.throws(() => C.plan(f.repo, 'missing', f.sha, 'refs/heads/main', f.mainSha))
  assert.throws(() => C.plan(f.repo, f.tag, f.sha, 'refs/heads/dev', f.mainSha))
  assert.throws(() => C.plan(f.repo, f.tag, f.sha, 'refs/heads/main', f.sha), /Controller\/main/)
  f.git('tag', `${f.tag}a`); assert.equal(f.plan().tag, f.tag)
  assert.throws(() => C.plan(f.repo, `${f.tag}a`, f.sha, 'refs/heads/main', f.mainSha), /Invalid canonical DEV/)
  f.git('tag', 'v1.1.119'); assert.throws(f.plan)
  f.git('update-ref', 'refs/remotes/origin/dev', f.mainSha); assert.throws(f.plan, /dev tip/)
})
test('divergent main, baseline discrepancy/missing, higher baseline and missing runtime block', t => {
  const f = fixture(t)
  f.git('update-ref', 'refs/remotes/origin/main', f.sha)
  assert.throws(() => C.plan(f.repo, f.tag, f.sha, 'refs/heads/main', f.sha), /already equals/)
  f.git('checkout', 'main'); f.put('different', 'main-only'); f.git('add', '.'); f.git('commit', '-m', 'diverge')
  const divergent = f.git('rev-parse', 'HEAD'); f.git('update-ref', 'refs/remotes/origin/main', divergent)
  assert.throws(() => C.plan(f.repo, f.tag, f.sha, 'refs/heads/main', divergent))
  const g = fixture(t); g.git('tag', 'v1.1.999'); assert.throws(g.plan, /exceed/)
  const h = fixture(t); h.git('tag', '-d', 'v1.1.62'); assert.throws(h.plan, /baseline missing/)
  const j = fixture(t); j.git('checkout', 'main'); j.put('web/package.json', '{"version":"1.1.108"}'); j.git('add', '.'); j.git('commit', '-m', 'discrepancy')
  const tip = j.git('rev-parse', 'HEAD'); j.git('checkout', 'dev'); j.git('merge', 'main', '-s', 'ours', '-m', 'reviewed ancestry fixture')
  const next = j.git('rev-parse', 'HEAD'); j.git('tag', 'v1.0.108-dev.12'); j.git('update-ref', 'refs/remotes/origin/main', tip); j.git('update-ref', 'refs/remotes/origin/dev', next)
  assert.throws(() => C.plan(j.repo, 'v1.0.108-dev.12', next, 'refs/heads/main', tip))
  assert.equal(C.runtimeContract(f.repo, 'a'.repeat(40)), false)
})
test('solo maintainer can separately approve their own protected run', () => {
  const env = protectedEnv()
  assert.equal(env.protection_rules[0].prevent_self_review, false)
  assert.equal(env.protection_rules[0].reviewers.length, 1)
  C.approvalContract(env, policies)
})
test('solo approval fails closed without the human maintainer, no bypass or exact main policy', () => {
  for (const change of [
    e => { e.name = 'production' },
    e => { e.can_admins_bypass = true },
    e => { delete e.can_admins_bypass },
    e => { e.protection_rules[0].prevent_self_review = true },
    e => { delete e.protection_rules[0].prevent_self_review },
    e => { e.protection_rules = [] },
    e => { e.protection_rules[0].reviewers = [] },
    e => { e.protection_rules[0].reviewers[0].type = 'Team' },
    e => { e.protection_rules[0].reviewers[0].reviewer.type = 'Bot' },
    e => { e.protection_rules[0].reviewers[0].reviewer.login = 'other' },
    e => { e.protection_rules[0].reviewers[0].reviewer.id = 1 },
    e => { e.deployment_branch_policy.custom_branch_policies = false },
    e => { e.deployment_branch_policy.protected_branches = true }
  ]) {
    const env = protectedEnv(); change(env); assert.throws(() => C.approvalContract(env, policies))
  }
  for (const branch_policies of [[], [{ name: '*', type: 'branch' }], [{ name: 'main', type: 'tag' }],
    [{ name: 'dev', type: 'branch' }], [...policies.branch_policies, { name: 'dev', type: 'branch' }]]) {
    assert.throws(() => C.approvalContract(protectedEnv(), { branch_policies }))
  }
})
test('Cloudflare proof rejects preview, generic success, old/short SHA, wrong producer/project and old time', () => {
  const sha = 'a'.repeat(40), after = '2026-10-04T01:00:00Z'
  assert.equal(C.deploymentProof(project(), deployment(sha), sha, after).project, 'gtar-web')
  for (const mutate of [d => { d.environment = 'preview' }, d => { d.deployment_trigger.metadata.commit_hash = sha.slice(0, 7) }, d => { d.deployment_trigger.type = 'ad_hoc' }, d => { d.project_id = 'other' }, d => { d.project_name = 'other' }, d => { d.created_on = after }, d => { d.created_on = 'invalid' }, d => { d.latest_stage.name = 'build' }, d => { d.latest_stage.status = 'failure' }, d => { d.source.type = 'gitlab' }, d => { d.deployment_trigger.metadata.branch = 'dev' }, d => { d.is_skipped = true }, d => { d.deployment_trigger.metadata.commit_dirty = true }]) {
    const d = deployment(sha); mutate(d); assert.throws(() => C.deploymentProof(project(), d, sha, after))
  }
  assert.throws(() => C.deploymentProof(project(), { conclusion: 'success', head_sha: sha }, sha, after))
  const p = project(); p.canonical_deployment.id = 'other'; assert.throws(() => C.deploymentProof(p, deployment(sha), sha, after))
  const q = project(); q.source.config.production_deployments_enabled = false; assert.throws(() => C.projectContract(q))
})
test('restored repository requires exact GTAR identity at both Cloudflare gates', () => {
  assert.equal(CANONICAL_REPOSITORY, require('../../.github/release_repository.cjs').url)
  const sha = 'a'.repeat(40), after = '2026-10-04T01:00:00Z'
  C.projectContract(project())
  C.deploymentProof(project(), deployment(sha), sha, after)
  for (const name of ['GTAR-Dev', 'GTAR1', 'gtar', 'Gtar', 'gtar-dev', 'GTAR-other', '*', '']) {
    const p = project(); p.source.config.repo_name = name
    assert.throws(() => C.projectContract(p), /GTAR Git integration/)
    const d = deployment(sha); d.source.config.repo_name = name
    assert.throws(() => C.deploymentProof(project(), d, sha, after), /production deployment proof/)
  }
  const p = project(); p.source.config.owner = 'other'
  assert.throws(() => C.projectContract(p))
  const d = deployment(sha); d.source.config.owner = 'other'
  assert.throws(() => C.deploymentProof(project(), d, sha, after))
})

test('untagged main installation and ancestry reconciliation cannot release production', t => {
  const f = fixture(t)
  f.git('checkout', 'main'); f.git('commit', '--allow-empty', '-m', 'owner controller installation')
  const installed = f.git('rev-parse', 'HEAD'), webTree = f.git('rev-parse', `${f.mainSha}:web`)
  assert.equal(f.git('rev-parse', `${installed}:web`), webTree)
  assert.equal(f.git('tag', '--points-at', installed), '')
  const adapter = (...args) => f.git(...args.map(a => a === CANONICAL_REPOSITORY ? 'origin' : a))
  const before = f.git('ls-remote', '--refs', 'origin')
  assert.throws(() => resolveReleaseIdentity(f.repo, { CF_PAGES_BRANCH: 'main', CF_PAGES_COMMIT_SHA: installed }, adapter), /one exact clean DEV checkpoint tag/)
  assert.throws(() => resolveReleaseIdentity(f.repo, { CF_PAGES_BRANCH: 'main', CF_PAGES_COMMIT_SHA: installed }, (...args) => {
    if (args[0] === 'fetch') throw new Error('GTAR canonical authority unavailable')
    return adapter(...args)
  }), /canonical authority unavailable/)
  assert.throws(() => C.plan(f.repo, f.tag, installed, 'refs/heads/main', installed), /Exact tag must equal expected_sha/)
  f.git('checkout', 'dev'); f.git('merge', '--no-ff', '-s', 'ours', 'main', '-m', 'preserve installation ancestry')
  const reconciled = f.git('rev-parse', 'HEAD')
  f.git('merge-base', '--is-ancestor', installed, reconciled)
  assert.equal(C.runtimeContract(f.repo, reconciled), true)
  f.git('update-ref', 'refs/remotes/origin/main', installed)
  f.git('update-ref', 'refs/remotes/origin/dev', reconciled)
  assert.throws(() => C.plan(f.repo, f.tag, reconciled, 'refs/heads/main', installed), /Exact tag must equal expected_sha/)
  assert.equal(f.git('ls-remote', '--refs', 'origin'), before)
})

test('atomic non-force promotion preserves exact source tree and never changes dev or create PROD tag', t => {
  const f = fixture(t), p = f.plan(), tree = f.git('rev-parse', `${f.sha}^{tree}`)
  const result = C.promote(f.repo, p)
  assert.equal(result.state, 'PROD_PROMOTED_BUT_UNVERIFIED'); assert.equal(result.pushExit, 0)
  const refs = f.git('ls-remote', '--refs', 'origin')
  assert.ok(!refs.includes(`refs/tags/${p.prodTag}`))
  assert.ok(refs.includes(`${f.sha}\trefs/heads/main`)); assert.ok(refs.includes(`${f.sha}\trefs/heads/dev`))
  assert.equal(f.git('rev-parse', `${f.sha}^{tree}`), tree)
  assert.throws(() => C.promote(f.repo, p), /stale/)
})
test('lost push response recovers by refs; rejection does not retry; unexpected tag or unknown refs require review', t => {
  const f = fixture(t), p = f.plan(); let calls = 0
  const result = C.promote(f.repo, p, (...args) => { calls++; spawnSync(...args); return { status: 1 } })
  assert.equal(calls, 1); assert.equal(result.state, 'PROD_PROMOTED_BUT_UNVERIFIED')
  const g = fixture(t), q = g.plan(); let rejected = 0
  assert.equal(C.promote(g.repo, q, () => { rejected++; return { status: 1 } }).state, 'NOT_PROMOTED'); assert.equal(rejected, 1)
  assert.equal(C.classify({ 'refs/heads/main': q.sha }, q), 'PROD_PROMOTED_BUT_UNVERIFIED')
  assert.equal(C.classify({ 'refs/heads/main': q.sha, [`refs/tags/${q.prodTag}`]: q.sha }, q), 'AMBIGUOUS_REFS_MANUAL_REVIEW')
  assert.equal(C.classify({ 'refs/heads/main': q.mainSha, [`refs/tags/${q.prodTag}`]: q.sha }, q), 'AMBIGUOUS_REFS_MANUAL_REVIEW')
  let reads = 0
  assert.equal(C.promote(g.repo, q, () => ({ status: 1 }), () => { if (++reads === 1) return { 'refs/heads/main': q.mainSha, 'refs/heads/dev': q.sha }; throw new Error('offline') }).state, 'AMBIGUOUS_REFS_MANUAL_REVIEW')
})
test('advertised main race rejects before mutation; unsupported atomic push fails closed', t => {
  const f = fixture(t), p = f.plan()
  const result = C.promote(f.repo, p, (cmd, args, opts) => {
    f.git('--git-dir', f.remote, 'update-ref', 'refs/heads/main', f.sha)
    return spawnSync(cmd, args, opts)
  })
  assert.notEqual(result.pushExit, 0); assert.equal(result.state, 'PROD_PROMOTED_BUT_UNVERIFIED')
  assert.ok(!f.git('ls-remote', '--refs', 'origin').includes(`refs/tags/${p.prodTag}`))
  const g = fixture(t); g.git('--git-dir', g.remote, 'config', 'receive.advertiseAtomic', 'false')
  assert.equal(C.promote(g.repo, g.plan()).state, 'NOT_PROMOTED')
})
test('main build identity derives exact DEV checkpoint for untagged RC and optional matching PROD tag without source rewrites', t => {
  const f = fixture(t), env = { CF_PAGES_BRANCH: 'main', CF_PAGES_COMMIT_SHA: f.sha }
  const adapter = (...args) => f.git(...args.map(a => a === CANONICAL_REPOSITORY ? 'origin' : a))
  assert.equal(resolveReleaseIdentity(f.repo, { CF_PAGES_BRANCH: 'dev' }), null)
  const before = f.git('status', '--porcelain')
  assert.deepEqual(resolveReleaseIdentity(f.repo, env, adapter), { version: '1.1.119', sourceTag: f.tag, sha: f.sha })
  C.promote(f.repo, f.plan())
  assert.deepEqual(resolveReleaseIdentity(f.repo, env, adapter), { version: '1.1.119', sourceTag: f.tag, sha: f.sha })
  assert.equal(f.git('status', '--porcelain'), before)
  // Owner-controlled stable tag on exact tested SHA produces identical identity with no commit or file edit.
  f.git('tag', 'v1.1.119', f.sha); f.git('push', 'origin', 'refs/tags/v1.1.119')
  assert.deepEqual(resolveReleaseIdentity(f.repo, env, adapter), { version: '1.1.119', sourceTag: f.tag, sha: f.sha })
  assert.throws(() => resolveReleaseIdentity(f.repo, { ...env, CF_PAGES_COMMIT_SHA: 'bad' }, adapter), /full commit/)
  assert.throws(() => resolveReleaseIdentity(f.repo, { ...env, VITE_APP_ENV: 'debug' }, adapter), /debug/)
  f.git('tag', 'v1.0.108-dev.12'); assert.throws(() => resolveReleaseIdentity(f.repo, env, adapter), /one exact clean/)
})
test('readiness needs no retired DEV rulesets; remaining external gates fail closed', async () => {
  const e = { GITHUB_REPOSITORY: 'ozzzmond/GTAR', GITHUB_REPOSITORY_ID: String(require('../../.github/release_repository.cjs').id), APPROVAL_READ_TOKEN: 'test', CF_ACCOUNT_ID: 'a'.repeat(32), CF_PAGES_READ_TOKEN: 'test' }
  const calls = []
  const fetcher = async url => {
    calls.push(url)
    if (url.endsWith('/gtar-production')) return protectedEnv()
    if (url.endsWith('/deployment-branch-policies')) return policies
    if (url.startsWith('https://api.cloudflare.com/')) return project()
    throw new Error(`Unexpected API read: ${url}`)
  }
  for (const id of [undefined, '', '1']) {
    await assert.rejects(C.externalGate({ ...e, GITHUB_REPOSITORY_ID: id }, fetcher), /GITHUB_REPOSITORY_ID/)
  }
  assert.equal(calls.length, 0)
  const ready = await C.externalGate(e, fetcher)
  assert.equal(ready.project.name, 'gtar-web')
  assert.equal(calls.length, 3)
  assert.deepEqual(calls.slice(0, 2), ['https://api.github.com/repos/ozzzmond/GTAR/environments/gtar-production', 'https://api.github.com/repos/ozzzmond/GTAR/environments/gtar-production/deployment-branch-policies'])
  assert.ok(calls.every(url => !url.includes('/rulesets')))
  await assert.rejects(C.externalGate(e, async () => { throw new Error('403') }), /403/)
  await assert.rejects(C.externalGate({ ...e, CF_ACCOUNT_ID: '' }, fetcher), /CF_ACCOUNT_ID/)
  for (const endpoint of ['/gtar-production', '/deployment-branch-policies', '/pages/projects/gtar-web']) {
    await assert.rejects(C.externalGate(e, async url => url.endsWith(endpoint) ? {} : fetcher(url)))
    await assert.rejects(C.externalGate(e, async url => {
      if (url.endsWith(endpoint)) throw new Error('read unavailable')
      return fetcher(url)
    }), /read unavailable/)
  }
  const p = { sha: 'a'.repeat(40), mainSha: 'b'.repeat(40), prodTag: 'v1.1.119' }, refs = { 'refs/heads/dev': p.sha }
  const validated = { VALIDATED_SHA: p.sha, PLANNED_MAIN: p.mainSha, PLANNED_PROD: p.prodTag, PLANNED_REFS: JSON.stringify(refs), PLANNED_PROTECTION: ready.protection }
  for (const change of [
    (url, data) => { if (url.endsWith('/gtar-production')) data.protection_rules.push({ type: 'wait_timer', wait_timer: 1 }) },
    (url, data) => { if (url.includes('api.cloudflare.com')) data.build_config = { build_command: 'changed' } }
  ]) {
    const fresh = await C.externalGate(e, async url => { const data = structuredClone(await fetcher(url)); change(url, data); return data })
    assert.notEqual(fresh.protection, ready.protection)
    assert.throws(() => C.freshContract(p, validated, refs, fresh.protection), /Post-approval/)
  }
})
test('workflow isolates tested source and protected mutation; fresh recheck, one validation, terminal report', () => {
  const promoteJob = yaml.split('  promote:\n')[1].split('  verify:\n')[0]
  assert.match(promoteJob, /needs: \[plan, validate\]/)
  assert.match(promoteJob, /environment: gtar-production/)
  assert.match(promoteJob, /name: Authorize \$\{\{ needs.plan.outputs.prod_tag \}\} from \$\{\{ needs.plan.outputs.sha \}\}/)
  assert.equal(yaml.split('environment: gtar-production').length - 1, 1)
  assert.equal(yaml.split('secrets.PROD_PUSH_TOKEN').length - 1, 1)
  assert.match(promoteJob, /secrets.PROD_PUSH_TOKEN/)
  assert.doesNotMatch(yaml, /review_pending_deployments|pending_deployments|environment:.*inputs/)
  const readme = readSource(path.join(root, 'RELEASE_WORKFLOW_README.md'))
  assert.match(readme, /self-review\*\* unchecked \(`false`\)/)
  assert.match(readme, /Approve and deploy/)
  assert.match(readme, /Dispatch,[\s\S]*are not\napproval/)
  assert.match(yaml, /environment: gtar-production/)
  assert.match(yaml, /ref: \$\{\{ github.sha \}\}/)
  assert.match(yaml, /ref: \$\{\{ needs.plan.outputs.sha \}\}/)
  assert.match(yaml, /VALIDATED_SHA:[\s\S]+PLANNED_REFS:/)
  assert.match(yaml, /token: \$\{\{ secrets.PROD_PUSH_TOKEN \}\}/)
  for (const cmd of ['npm ci', 'npm run test:all', 'npm run lint:sync', 'npm run build']) assert.equal(yaml.split(`run: ${cmd}\n`).length - 1, 1)
  assert.match(yaml, /needs: \[plan, validate, promote, verify\]/)
  assert.doesNotMatch(yaml, /contents: write|wrangler|gradle|\.apk|setup-java|release_metadata\.py/)
  assert.doesNotMatch(yaml, /^  (push|schedule|pull_request):/m)
  const source = readSource(path.join(root, '.github/prod_controller.cjs'))
  assert.match(source, /Post-approval state differs/); assert.match(source, /'push', '--atomic'/)
  assert.doesNotMatch(source, /--force|force-with-lease/)
  assert.doesNotMatch(source, /freezeContract|gtar-release-freeze|\/rulesets/)
  assert.doesNotMatch(yaml, /gtar-release-freeze|\/rulesets/)
  assert.match(source, /PROD_PROMOTED_BUT_UNVERIFIED/)
})
test('post approval rejects any validated SHA/main/tag/ref/protection drift', () => {
  const p = { sha: 'a'.repeat(40), mainSha: 'b'.repeat(40), prodTag: 'v1.1.119' }, refs = { 'refs/heads/dev': p.sha }
  const e = { VALIDATED_SHA: p.sha, PLANNED_MAIN: p.mainSha, PLANNED_PROD: p.prodTag, PLANNED_REFS: JSON.stringify(refs), PLANNED_PROTECTION: 'protected' }
  C.freshContract(p, e, refs, 'protected')
  for (const key of Object.keys(e)) assert.throws(() => C.freshContract(p, { ...e, [key]: 'changed' }, refs, 'protected'), /Post-approval/)
})
test('scoped snapshot ignores unrelated refs and rejects every scoped drift', t => {
  const f = fixture(t), p = f.plan()
  const refs = Object.fromEntries(f.git('ls-remote', '--refs', 'origin').split('\n').map(line => { const [sha, ref] = line.split(/\s+/); return [ref, sha] }))
  const scoped = C.scopedRefs(refs, p)
  C.snapshotContract(f.repo, scoped, p)
  const e = { VALIDATED_SHA: p.sha, PLANNED_MAIN: p.mainSha, PLANNED_PROD: p.prodTag, PLANNED_REFS: JSON.stringify(scoped), PLANNED_PROTECTION: 'protected' }
  for (const ref of ['refs/pull/999/head', 'refs/tags/unrelated', 'refs/tags/v1.1.0-dev.1']) {
    assert.deepEqual(C.scopedRefs({ ...refs, [ref]: p.mainSha }, p), scoped)
    C.freshContract(p, e, C.scopedRefs({ ...refs, [ref]: p.sha }, p), 'protected')
  }
  for (const ref of Object.keys(scoped)) {
    const changed = { ...refs, [ref]: scoped[ref] === p.sha ? p.mainSha : p.sha }
    assert.throws(() => C.freshContract(p, e, C.scopedRefs(changed, p), 'protected'), /Post-approval/)
    assert.throws(() => C.snapshotContract(f.repo, C.scopedRefs(changed, p), p), /Scoped ref|collision/)
    const missing = { ...refs }; delete missing[ref]
    if (scoped[ref]) assert.throws(() => C.snapshotContract(f.repo, C.scopedRefs(missing, p), p), /Scoped ref/)
  }
})

test('runtime proof binds deployed artifact version and source tag to exact promoted SHA', () => {
  const sha = 'a'.repeat(40), identity = { sha, version: '1.1.119', sourceTag: 'v1.0.108-dev.11' }
  C.runtimeProof(identity, sha, 'v1.1.119')
  for (const changed of [{ sha: 'b'.repeat(40) }, { version: '1.1.108' }, { sourceTag: 'v1.0.108-dev.11a' }, { sourceTag: 'v1.0.108-dev.10' }]) assert.throws(() => C.runtimeProof({ ...identity, ...changed }, sha, 'v1.1.119'))
})
test('terminal report keeps dry, verified, unverified and ambiguous outcomes distinct', () => {
  const report = yaml.split('      - name: Report actual terminal state')[1].split('        run: |\n')[1]
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gtar-report-'))
  try {
    for (const [dry, planResult, promotion, verify, exit, text] of [
      ['true', 'success', '', '', 0, 'DRY_RUN_READY'], ['false', 'success', 'PROD_PROMOTED_BUT_UNVERIFIED', 'VERIFIED_PROD', 0, 'VERIFIED_PROD'],
      ['false', 'success', 'PROD_PROMOTED_BUT_UNVERIFIED', '', 1, 'PROD_PROMOTED_BUT_UNVERIFIED'], ['false', 'success', 'AMBIGUOUS_REFS_MANUAL_REVIEW', '', 1, 'AMBIGUOUS_REFS_MANUAL_REVIEW'],
      ['false', 'failure', '', '', 1, 'BLOCKED_NOT_PROMOTED']
    ]) {
      const summary = path.join(dir, 'summary'); fs.writeFileSync(summary, '')
      const bashCmd = process.platform === 'win32'
        ? (fs.existsSync('C:\\Program Files\\Git\\bin\\bash.exe') ? 'C:\\Program Files\\Git\\bin\\bash.exe' : (fs.existsSync('C:\\Program Files\\Git\\usr\\bin\\bash.exe') ? 'C:\\Program Files\\Git\\usr\\bin\\bash.exe' : 'bash'))
        : 'bash'
      const r = spawnSync(bashCmd, ['-c', report], { env: { ...process.env, GITHUB_STEP_SUMMARY: summary, DRY_RUN: dry, PLAN_RESULT: planResult, PROMOTE_STATE: promotion, VERIFY_STATE: verify } })
      assert.equal(r.status, exit); assert.ok(fs.readFileSync(summary, 'utf8').includes(text))
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})


test('numeric R2 DEV moves before selection refresh safely, unrelated drift does not block promotion', t => {
  const f = fixture(t, 'v1.1.0-dev.2')
  const older = 'v1.1.0-dev.1'
  f.git('tag', older, f.mainSha); f.git('push', 'origin', `refs/tags/${older}`)
  // Remote movement is confined to this disposable repository.
  f.git('--git-dir', f.remote, 'update-ref', `refs/tags/${older}`, f.sha)
  f.git('update-ref', 'refs/tags/' + f.tag, f.mainSha)
  C.refresh(f.repo)
  assert.equal(f.git('rev-parse', `refs/tags/${older}`), f.sha)
  assert.equal(f.git('rev-parse', 'refs/tags/' + f.tag), f.sha)
  const p = f.plan()
  const read = () => Object.fromEntries(f.git('ls-remote', '--refs', 'origin').split('\n').filter(Boolean).map(line => { const [sha, ref] = line.split(/\s+/); return [ref, sha] }))
  const planned = C.scopedRefs(read(), p)
  f.git('--git-dir', f.remote, 'update-ref', 'refs/pull/999/head', f.sha)
  f.git('--git-dir', f.remote, 'update-ref', `refs/tags/${older}`, f.mainSha)
  f.git('--git-dir', f.remote, 'update-ref', 'refs/tags/unrelated', f.sha)
  C.refresh(f.repo)
  const fresh = f.plan()
  C.freshContract(fresh, { VALIDATED_SHA: p.sha, PLANNED_MAIN: p.mainSha, PLANNED_PROD: p.prodTag, PLANNED_REFS: JSON.stringify(planned), PLANNED_PROTECTION: 'test' }, C.scopedRefs(read(), fresh), 'test')
  assert.equal(C.promote(f.repo, fresh).state, 'PROD_PROMOTED_BUT_UNVERIFIED')
})

test('PROD and non-R2 tag fetches remain non-forced', t => {
  for (const tag of ['v1.1.62', 'v1.0.10-dev.1']) {
    const f = fixture(t, 'v1.1.0-dev.2')
    if (tag !== 'v1.1.62') { f.git('tag', tag, f.mainSha); f.git('push', 'origin', `refs/tags/${tag}`) }
    f.git('--git-dir', f.remote, 'update-ref', `refs/tags/${tag}`, f.sha)
    assert.throws(() => C.refresh(f.repo))
    assert.equal(f.git('rev-parse', `refs/tags/${tag}`), f.mainSha)
  }
})

test('all historical letters cannot change latest numeric plan or production identity', t => {
  const f = fixture(t)
  const historical = execFileSync('git', ['tag', '--list'], { cwd: root, encoding: 'utf8' }).trim().split('\n').filter(t => /^v1\.0\.\d+-dev\.\d+[a-z]$/.test(t))
  assert.equal(historical.length, 38)
  for (const tag of historical) f.git('tag', tag, f.sha)
  assert.equal(f.plan().tag, f.tag)
  assert.equal(C.promote(f.repo, f.plan()).state, 'PROD_PROMOTED_BUT_UNVERIFIED')
  const adapter = (...args) => f.git(...args.map(a => a === CANONICAL_REPOSITORY ? 'origin' : a))
  assert.equal(resolveReleaseIdentity(f.repo, { CF_PAGES_BRANCH: 'main', CF_PAGES_COMMIT_SHA: f.sha }, adapter).sourceTag, f.tag)
})

test('same PROD mapping cannot bypass latest numeric or create-only collision gates', t => {
  const f = fixture(t, 'v1.1.0-dev.2')
  const other = 'v1.1.1-dev.1'
  assert.equal(parseDevTag(f.tag).prodTag, parseDevTag(other).prodTag)
  f.git('tag', other, f.sha)
  assert.throws(f.plan, /Not latest canonical DEV.*v1\.1\.1-dev\.1.*v1\.2\.2/)
  // A genuine new checkpoint on the higher base must still reject a used PROD tag.
  for (const file of ['web/package.json', 'web/package-lock.json', 'web/src/types/gtar.ts', 'web/functions/lib/authCore.ts']) {
    f.put(file, fs.readFileSync(path.join(f.repo, file), 'utf8').replaceAll(f.tag.slice(1), other.slice(1)))
  }
  f.git('add', '.'); f.git('commit', '-m', 'higher base')
  const sha = f.git('rev-parse', 'HEAD')
  f.git('tag', '-f', other, sha); f.git('update-ref', 'refs/remotes/origin/dev', sha)
  f.git('tag', 'v1.2.2', f.mainSha)
  assert.throws(() => C.plan(f.repo, other, sha, 'refs/heads/main', f.mainSha), /PROD tag collision/)
})

test('each trusted helper including repository identity rejects byte changes and missing files', t => {
  for (const file of ['release_identity.cjs', 'release_metadata.cjs', 'release_repository.cjs']) {
    const f = fixture(t)
    const target = `.github/${file}`
    f.put(target, fs.readFileSync(path.join(f.repo, target), 'utf8').replace('const ', 'const  ').replace('module.exports = ', 'module.exports  = '))
    f.git('add', '.'); f.git('commit', '-m', 'one byte divergence')
    assert.equal(C.runtimeContract(f.repo, f.git('rev-parse', 'HEAD')), false, file)
    f.put(target, fs.readFileSync(path.join(root, target), 'utf8') + ' ')
    f.git('add', '.'); f.git('commit', '-m', 'trailing byte divergence')
    assert.equal(C.runtimeContract(f.repo, f.git('rev-parse', 'HEAD')), false, file)
    f.git('rm', target); f.git('commit', '-m', 'missing trusted helper')
    assert.equal(C.runtimeContract(f.repo, f.git('rev-parse', 'HEAD')), false, file)
  }
})


test('moved unrelated and lettered tags remain inert during fetch and plan', t => {
  const f = fixture(t, 'v1.1.0-dev.2')
  for (const tag of ['unrelated', 'v1.1.0-dev.1a', 'v1.0.130-dev.4a']) {
    f.git('tag', tag, f.mainSha); f.git('push', 'origin', `refs/tags/${tag}`)
    f.git('--git-dir', f.remote, 'update-ref', `refs/tags/${tag}`, f.sha)
  }
  C.refresh(f.repo)
  assert.equal(f.plan().tag, f.tag)
  for (const tag of ['unrelated', 'v1.1.0-dev.1a', 'v1.0.130-dev.4a']) {
    assert.equal(f.git('rev-parse', `refs/tags/${tag}`), f.mainSha)
  }
})

test('plan ignores stray higher dev.0 tags; dry-run mapping remains v1.2.4', t => {
  const f = fixture(t, 'v1.1.3-dev.1')
  f.git('tag', 'v1.1.999-dev.0')
  const before = f.git('show-ref'), p = f.plan()
  assert.equal(p.prodTag, 'v1.2.4')
  assert.equal(p.nextDevTag, 'v1.1.4-dev.0')
  assert.equal(f.git('show-ref'), before)
})

test('baseline plan, promote and CLI modes fail before any mutation', async t => {
  const f = fixture(t, 'v1.1.4-dev.0'), before = f.git('show-ref')
  assert.equal(inspectCheckpoint(f.repo, f.tag).promotable, false)
  assert.throws(f.plan, /NON_PROMOTABLE/)
  const forbidden = () => { assert.fail('baseline must not invoke mutation or ref inspection') }
  assert.throws(() => C.promote(f.repo, { tag: f.tag }, forbidden, forbidden), /NON_PROMOTABLE/)
  for (const mode of ['plan', 'promote']) {
    await assert.rejects(() => C.main(mode, { DEV_TAG: f.tag }), /NON_PROMOTABLE/)
  }
  const adapter = (...args) => {
    if (args[0] === 'fetch') return ''
    if (args[0] === 'ls-remote') return f.git('show-ref', '--tags')
    return f.git(...args)
  }
  for (const env of [{ GTAR_VALIDATE_SHA: f.sha }, { CF_PAGES_BRANCH: 'main', CF_PAGES_COMMIT_SHA: f.sha }]) {
    assert.throws(() => resolveReleaseIdentity(f.repo, env, adapter), /one exact clean DEV/)
  }
  const { resolveDevIdentity } = require('../../.github/release_identity.cjs')
  const dev = resolveDevIdentity(f.repo, { REQUESTED_TAG: f.tag }, adapter)
  assert.equal(dev.tag, f.tag)
  assert.equal(dev.promotable, false)
  assert.equal(f.git('show-ref'), before)
})

test('GH693: consecutive untagged PROD RCs advance monotonically past stale stable tag and support tag-only promotion', t => {
  const f = fixture(t, 'v1.1.11-dev.1')
  const p1 = f.plan()
  assert.equal(p1.baseline, 'v1.1.62')
  assert.equal(p1.currentProdTag, 'v1.1.62')
  assert.equal(p1.prodTag, 'v1.2.12')
  assert.equal(C.promote(f.repo, p1).state, 'PROD_PROMOTED_BUT_UNVERIFIED')
  assert.ok(!f.git('ls-remote', '--refs', 'origin').includes('refs/tags/v1.2.12'))
  f.git('update-ref', 'refs/remotes/origin/main', f.sha)

  let prevVersion = f.tag.slice(1)
  const stamp = nextTag => {
    const nextVersion = nextTag.slice(1)
    for (const file of ['web/package.json', 'web/package-lock.json', 'web/src/types/gtar.ts', 'web/functions/lib/authCore.ts']) {
      f.put(file, fs.readFileSync(path.join(f.repo, file), 'utf8').replaceAll(prevVersion, nextVersion))
    }
    prevVersion = nextVersion
    f.git('add', '.'); f.git('commit', '-m', `checkpoint ${nextTag}`)
    const s = f.git('rev-parse', 'HEAD')
    f.git('tag', nextTag, s); f.git('update-ref', 'refs/heads/dev', s); f.git('update-ref', 'refs/remotes/origin/dev', s); f.git('push', 'origin', 'dev', `refs/tags/${nextTag}`)
    return s
  }

  // Attempting to promote a candidate with the same PROD version (1.2.12) as the untagged RC on main fails closed.
  const sameProdTag = 'v1.1.12-dev.0'
  const sSame = stamp(sameProdTag)
  assert.throws(() => C.plan(f.repo, sameProdTag, sSame, 'refs/heads/main', f.sha), /NON_PROMOTABLE/)

  // Next promotable candidate (1.1.12-dev.1 -> 1.2.13) succeeds even though 1.2.12 is untagged.
  const tag2 = 'v1.1.12-dev.1'
  const sha2 = stamp(tag2)
  const p2 = C.plan(f.repo, tag2, sha2, 'refs/heads/main', f.sha)
  assert.equal(p2.baseline, 'v1.1.62')
  assert.equal(p2.currentProdTag, 'v1.2.12')
  assert.equal(p2.prodTag, 'v1.2.13')
  assert.equal(C.promote(f.repo, p2).state, 'PROD_PROMOTED_BUT_UNVERIFIED')
  assert.ok(!f.git('ls-remote', '--refs', 'origin').includes('refs/tags/v1.2.13'))
  f.git('update-ref', 'refs/remotes/origin/main', sha2)

  // Verify untagged RC identity on main, then owner-controlled stable tag-only promotion with no commit or file edit.
  const adapter = (...args) => f.git(...args.map(a => a === CANONICAL_REPOSITORY ? 'origin' : a))
  const env2 = { CF_PAGES_BRANCH: 'main', CF_PAGES_COMMIT_SHA: sha2 }
  assert.deepEqual(resolveReleaseIdentity(f.repo, env2, adapter), { version: '1.2.13', sourceTag: tag2, sha: sha2 })
  f.git('tag', 'v1.2.13', sha2); f.git('push', 'origin', 'refs/tags/v1.2.13')
  assert.deepEqual(resolveReleaseIdentity(f.repo, env2, adapter), { version: '1.2.13', sourceTag: tag2, sha: sha2 })

  // Mismatched/colliding PROD tag on wrong SHA fails closed.
  f.git('tag', '-f', 'v1.2.13', f.mainSha); f.git('push', '-f', 'origin', 'refs/tags/v1.2.13')
  assert.throws(() => resolveReleaseIdentity(f.repo, env2, adapter), /Canonical release tag missing\/mismatched/)
})
