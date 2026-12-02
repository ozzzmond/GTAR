// Trusted controller code: executed only from the reviewed dispatch SHA.
const { execFileSync, spawnSync } = require('node:child_process')
const { readFileSync, writeFileSync, appendFileSync, mkdirSync } = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { parseDevTag, inspectCheckpoint, compareDevTags, parseProdTag, compareProdTags, fetchReleaseTags, HISTORICAL_TAG_EXCEPTIONS } = require('./release_metadata.cjs')
const repository = require('./release_repository.cjs')
const { ABANDONED_PROD } = require('./release_identity.cjs')
const gitAt = root => (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const must = (ok, message) => { if (!ok) throw new Error(message) }
const SAFE_TRANSPORT_CODES = new Set(['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_SOCKET', 'CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'])
function classifyVerificationFailure(stage, error) {
  const allowed = new Set(['github-environment', 'github-policy', 'cloudflare-project', 'cloudflare-deployment', 'runtime-release', 'runtime-identity', 'git-refs', 'deployment-contract'])
  const safeStage = allowed.has(stage) ? stage : 'deployment-contract'
  const status = error?.httpStatus
  if (Number.isInteger(status) && status >= 300 && status <= 599) {
    return { stage: safeStage, category: status === 429 || status >= 500 ? 'HTTP_TRANSIENT' : 'HTTP_DENIED', detail: `HTTP_${status}` }
  }
  if (error?.redirectBlocked === true) return { stage: safeStage, category: 'REDIRECT_BLOCKED', detail: 'REDIRECT' }
  if (error instanceof TypeError || error?.name === 'TimeoutError' || error?.name === 'AbortError') {
    const code = error?.cause?.code
    return { stage: safeStage, category: 'TRANSPORT', detail: SAFE_TRANSPORT_CODES.has(code) ? code : 'UNKNOWN' }
  }
  return { stage: safeStage, category: 'CONTRACT', detail: 'CHECK_FAILED' }
}
async function verifyStage(stage, operation) {
  try { return await operation() }
  catch (error) { error.verificationStage = stage; throw error }
}

// One reviewed migration state; these pins are never inputs or package-derived PROD identity.
const LEGACY_PROD = Object.freeze({
  tag: 'v1.1.62',
  sha: 'b7c51af72e63c9e77c3b8f7ee558d4198dd5fa0e',
  anchor: '95408a9234f59fe83bb6d2e85a4d38e73d4d1117',
  webTree: '9558867c347fecbc67d4dfe8b97c549c36d390ef',
  packageVersion: '1.1.108',
  runtimeVersion: '1.1.108',
  devVersion: '1.0.106-dev.2'
})
function legacyReconciliation(root, baseline, baselineSha, mainSha, git = gitAt(root)) {
  // A newer canonical PROD automatically retires the exception; normal gates still apply.
  if (baseline !== LEGACY_PROD.tag) return false
  must(baselineSha === LEGACY_PROD.sha, 'Legacy reconciliation canonical PROD SHA mismatch')
  const anchor = git('rev-parse', '--verify', `${LEGACY_PROD.anchor}^{commit}`)
  must(anchor === LEGACY_PROD.anchor, 'Legacy reconciliation reviewed main anchor mismatch')
  git('merge-base', '--is-ancestor', baselineSha, anchor)
  // Allow the reviewed controller/docs-only PR to land without changing historical Web identity.
  git('merge-base', '--is-ancestor', anchor, mainSha)
  for (const sha of new Set([anchor, mainSha])) {
    must(git('rev-parse', `${sha}:web`) === LEGACY_PROD.webTree, 'Legacy reconciliation reviewed Web tree mismatch')
    const pkg = JSON.parse(git('show', `${sha}:web/package.json`))
    const lock = JSON.parse(git('show', `${sha}:web/package-lock.json`))
    must([pkg.version, lock.version, lock.packages?.['']?.version].every(v => v === LEGACY_PROD.packageVersion),
      'Legacy reconciliation package/lock stamps mismatch')
    const types = git('show', `${sha}:web/src/types/gtar.ts`)
    const stamp = name => {
      const matches = [...types.matchAll(new RegExp(`^export const ${name} = '([^']+)';?$`, 'gm'))]
      return matches.length === 1 ? matches[0][1] : null
    }
    must(stamp('GTAR_APP_VERSION') === LEGACY_PROD.runtimeVersion && stamp('GTAR_DEV_VERSION') === LEGACY_PROD.devVersion,
      'Legacy reconciliation runtime stamps mismatch')
  }
  return true
}

// Failed historical release is an ancestry anchor, never deployed-production proof.
function abandonedBaseline(root, baseline, baselineSha, mainSha, git = gitAt(root)) {
  if (baseline !== ABANDONED_PROD.tag) return false
  must(baselineSha === ABANDONED_PROD.sha, 'Abandoned PROD tag moved; immutable history required')
  must(git('rev-parse', `${baselineSha}^{tree}`) === ABANDONED_PROD.tree, 'Abandoned baseline tree mismatch')
  const checkpoint = inspectCheckpoint(root, ABANDONED_PROD.sourceTag)
  must(checkpoint.sha === baselineSha && checkpoint.prodTag === baseline, 'Abandoned baseline source identity mismatch')
  git('merge-base', '--is-ancestor', baselineSha, mainSha)
  return true
}

function plan(root, tag, expectedSha, controllerRef, controllerSha) {
  const git = gitAt(root)
  must(controllerRef === 'refs/heads/main', 'Dispatch reviewed main controller only')
  must(/^[0-9a-f]{40}$/.test(expectedSha), 'expected_sha must be full lowercase SHA')
  const parsed = parseDevTag(tag)
  must(parsed.promotable, 'NON_PROMOTABLE: dev.0 is a baseline stamp, not a promotion checkpoint')
  must(parsed.prodTag !== ABANDONED_PROD.tag && expectedSha !== ABANDONED_PROD.sha, 'Abandoned PROD release cannot be reused; new identity required')
  const checkpoint = inspectCheckpoint(root, tag)
  must(checkpoint.promotable !== false, 'Checkpoint metadata mismatch is not promotable')
  must(checkpoint.sha === expectedSha, 'Exact tag must equal expected_sha')
  const devSha = git('rev-parse', 'refs/remotes/origin/dev^{commit}')
  const mainSha = git('rev-parse', 'refs/remotes/origin/main^{commit}')
  must(devSha === expectedSha, 'dev tip is not exactly checkpoint')
  must(mainSha === controllerSha, 'Controller/main changed since dispatch')
  must(mainSha !== expectedSha, 'main already equals checkpoint')
  git('merge-base', '--is-ancestor', mainSha, expectedSha)
  const tags = git('tag', '--list').split('\n').filter(Boolean)
  const devTags = tags.flatMap(t => { try { const p = parseDevTag(t); return p.promotable ? [p] : [] } catch { return [] } })
    .sort((a, b) => compareDevTags(b, a))
  must(devTags[0]?.tag === tag, `Not latest canonical DEV (numeric tags only): latest ${devTags[0]?.tag}; candidate ${tag} maps to ${parsed.prodTag}`)
  must(!tags.includes(parsed.prodTag), 'PROD tag collision; never overwrite')
  const prod = tags.filter(t => /^v1\.(?:1\.[1-9]\d*|2\.(?:0|[1-9]\d*))$/.test(t)).sort((a, b) => compareProdTags(b, a))
  must(prod.length, 'Canonical PROD baseline missing/unsafe')
  prod.forEach(parseProdTag)
  const baseline = prod[0], baselineSha = git('rev-parse', `refs/tags/${baseline}^{commit}`)
  must(compareProdTags(parsed.prodTag, baseline) > 0, 'PROD version must exceed baseline')
  git('merge-base', '--is-ancestor', baselineSha, mainSha)
  const abandoned = abandonedBaseline(root, baseline, baselineSha, mainSha)
  const pkg = sha => JSON.parse(git('show', `${sha}:web/package.json`)).version
  // Legacy PROD uses committed package. Future exact-source PROD uses tag/build identity.
  const derived = sha => {
    const candidates = tags.flatMap(t => { try { const p = inspectCheckpoint(root, t); return p.sha === sha && p.promotable !== false && p.prodTag === baseline ? [p] : [] } catch { return [] } })
    return candidates.length === 1 && runtimeContract(root, sha, false)
  }
  must(abandoned || pkg(baselineSha) === baseline.slice(1) || derived(baselineSha), 'Baseline tagged metadata conflicts with release identity')
  let currentProdTag = baseline
  if (mainSha !== baselineSha && pkg(mainSha) !== baseline.slice(1) && runtimeContract(root, mainSha, false)) {
    const mainDevTags = git('tag', '--points-at', mainSha).split('\n').filter(Boolean)
      .flatMap(t => { try { const p = parseDevTag(t); return p.promotable && !HISTORICAL_TAG_EXCEPTIONS[t] ? [p] : [] } catch { return [] } })
    must(mainDevTags.length <= 1, 'Ambiguous DEV checkpoint tags at main')
    if (mainDevTags.length === 1) {
      const mainCheckpoint = inspectCheckpoint(root, mainDevTags[0].tag)
      must(mainCheckpoint.promotable !== false && mainCheckpoint.sha === mainSha, 'Invalid DEV checkpoint at main')
      must(compareProdTags(mainCheckpoint.prodTag, baseline) > 0, 'main checkpoint PROD version must exceed baseline')
      currentProdTag = mainCheckpoint.prodTag
    } else {
      must(abandoned || derived(baselineSha), 'main package/baseline discrepancy requires reviewed reconciliation')
    }
  } else {
    must(pkg(mainSha) === baseline.slice(1) || (runtimeContract(root, mainSha, false) && (abandoned || derived(baselineSha))) ||
      legacyReconciliation(root, baseline, baselineSha, mainSha), 'main package/baseline discrepancy requires reviewed reconciliation')
  }
  must(compareProdTags(parsed.prodTag, currentProdTag) > 0, 'PROD version must exceed current deployed PROD version')
  must(runtimeContract(root, expectedSha), 'Tag-derived runtime identity contract missing/different from controller')
  return { ...parsed, sha: expectedSha, devSha, mainSha, baseline, baselineSha, currentProdTag, controllerSha }
}
function runtimeContract(root, sha, exact = true) {
  const git = gitAt(root)
  try {
    // Historical tag-derived baselines predate the repository helper; exact checkpoints must include it.
    for (const file of ['.github/release_identity.cjs', '.github/release_metadata.cjs', ...(exact ? ['.github/release_repository.cjs'] : [])]) {
      const content = execFileSync('git', ['show', `${sha}:${file}`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      if (!content || !content.trim()) return false
      if (exact) {
        if (content !== readFileSync(path.join(__dirname, path.basename(file)), 'utf8')) return false
      }
    }
    return git('show', `${sha}:web/vite.config.ts`).includes('resolveReleaseIdentity') &&
      git('show', `${sha}:web/src/types/gtar.ts`).includes('typeof __GTAR_PROD_VERSION__')
  } catch { return false }
}
function approvalContract(env, policies) {
  const reviewers = env.protection_rules?.find(r => r.type === 'required_reviewers')
  // Native environment approval is a separate human action after validation.
  // The sole maintainer may approve their own run; dispatch alone never releases secrets.
  const maintainer = reviewers?.reviewers?.some(r => r.type === 'User' &&
    r.reviewer?.type === 'User' && r.reviewer.login === 'ozzzmond' && r.reviewer.id === 17817198)
  must(env.name === 'gtar-production' && reviewers?.prevent_self_review === false && maintainer && env.can_admins_bypass === false,
    'gtar-production requires maintainer ozzzmond as human reviewer, self approval allowed, no admin bypass')
  must(env.deployment_branch_policy?.custom_branch_policies === true && env.deployment_branch_policy?.protected_branches === false &&
    policies.branch_policies?.length === 1 && policies.branch_policies[0].name === 'main' && policies.branch_policies[0].type === 'branch',
    'Approval environment must allow only main branch')
}
function projectContract(p) {
  const c = p.source?.config
  must(p.name === 'gtar-web' && typeof p.id === 'string' && p.id && p.production_branch === 'main' && p.source?.type === 'github' &&
    c?.owner === repository.owner && c.repo_name === repository.name && c.production_branch === 'main' && c.production_deployments_enabled === true,
    `Cloudflare gtar-web must use ${repository.owner}/${repository.name} Git integration with main production enabled`)
}
function deploymentProof(p, d, sha, after) {
  projectContract(p)
  const m = d.deployment_trigger?.metadata
  must(d.project_name === p.name && d.project_id === p.id && d.environment === 'production' &&
    d.source?.type === 'github' && d.source.config?.owner === repository.owner && d.source.config?.repo_name === repository.name &&
    d.deployment_trigger?.type === 'github:push' && m?.branch === 'main' && m.commit_hash === sha && m.commit_dirty === false &&
    d.is_skipped === false && d.latest_stage?.name === 'deploy' && d.latest_stage.status === 'success' &&
    Number.isFinite(Date.parse(d.created_on)) && Date.parse(d.created_on) > Date.parse(after) &&
    p.canonical_deployment?.id === d.id,
    'Insufficient trusted fresh exact-SHA production deployment proof')
  return { deployment: d.id, sha, environment: d.environment, project: p.name }
}
async function getJson(url, token, cloudflare = false) {
  must(token, 'Required read/push credential missing')
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(20000), redirect: 'manual' })
  if (!response.ok) {
    const error = new Error('Read API HTTP failure')
    if (response.status >= 300 && response.status < 400) error.redirectBlocked = true
    else error.httpStatus = response.status
    throw error
  }
  const data = await response.json()
  if (cloudflare) { must(data.success === true, 'Cloudflare read API unsuccessful'); return data.result }
  return data
}
async function externalGate(e, fetcher = getJson, withStages = false) {
  must(e.GITHUB_REPOSITORY_ID === String(repository.id), 'GITHUB_REPOSITORY_ID missing/mismatched')
  const base = `https://api.github.com/repos/${e.GITHUB_REPOSITORY}`
  const read = (stage, ...args) => withStages ? verifyStage(stage, () => fetcher(...args)) : fetcher(...args)
  const env = await read('github-environment', `${base}/environments/gtar-production`, e.APPROVAL_READ_TOKEN)
  const policies = await read('github-policy', `${base}/environments/gtar-production/deployment-branch-policies`, e.APPROVAL_READ_TOKEN)
  approvalContract(env, policies)
  must(/^[0-9a-f]{32}$/.test(e.CF_ACCOUNT_ID || ''), 'CF_ACCOUNT_ID missing/invalid')
  const cf = `https://api.cloudflare.com/client/v4/accounts/${e.CF_ACCOUNT_ID}/pages/projects/gtar-web`
  const project = await read('cloudflare-project', cf, e.CF_PAGES_READ_TOKEN, true)
  projectContract(project)
  const protection = createHash('sha256').update(JSON.stringify({ env, policies, project: { id: project.id, name: project.name, production_branch: project.production_branch, source: project.source, build_config: project.build_config, d1: project.deployment_configs?.production?.d1_databases } })).digest('hex')
  return { project, cf, protection }
}
function refresh(root) {
  const git = gitAt(root)
  // Refresh numeric R2 DEV tags; scoped snapshots detect selected-ref drift.
  fetchReleaseTags(git, 'origin', ['+refs/heads/dev:refs/remotes/origin/dev', '+refs/heads/main:refs/remotes/origin/main'])
}
// Read committed configuration and blobs only; never execute checkpoint code or SQL.
function migrationCheckpoint(root, sha, controllerSha, git = gitAt(root)) {
  must([sha, controllerSha].every(s => /^[0-9a-f]{40}$/.test(s || '')), 'D1 checkpoint SHA invalid')
  const config = at => {
    let c
    // Current canonical jsonc is strict JSON. Unsupported syntax fails closed.
    try { c = JSON.parse(git('show', `${at}:web/wrangler.jsonc`)) } catch { throw new Error('D1 committed configuration unreadable/unsupported') }
    const binding = list => {
      must(Array.isArray(list) && list.length === 1 && list[0]?.binding === 'DB', 'D1 binding configuration unknown')
      return list[0]
    }
    const top = binding(c.d1_databases), prod = binding(c.env?.production?.d1_databases), dev = binding(c.env?.preview?.d1_databases)
    const identity = b => ({ name: b.database_name, id: b.database_id, dir: b.migrations_dir || 'migrations', table: b.migrations_table || 'd1_migrations' })
    const p = identity(prod)
    must(p.name === 'gtar-db-prod' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(p.id || '') &&
      p.dir === 'migrations' && p.table === 'd1_migrations' && !prod.migrations_pattern && !top.migrations_pattern &&
      JSON.stringify(identity(top)) === JSON.stringify(p) && dev.database_name === 'gtar-db-dev' && dev.database_id !== p.id,
    'D1 PROD/DEV configuration inconsistent/unsupported')
    return p
  }
  const selected = config(sha), trusted = config(controllerSha)
  must(JSON.stringify(selected) === JSON.stringify(trusted), 'D1 checkpoint differs from reviewed PROD configuration')
  let entries
  try { entries = git('ls-tree', '-r', sha, '--', 'web/migrations').split('\n').filter(Boolean) } catch { throw new Error('D1 checkpoint migrations unreadable') }
  const numbers = new Set()
  const names = entries.map(entry => {
    const match = /^100644 blob [0-9a-f]{40}\tweb\/migrations\/([0-9]{4,}_[A-Za-z0-9_-]+\.sql)$/.exec(entry)
    must(match, 'D1 canonical migration layout unknown/unsupported')
    const name = match[1], number = Number(name.split('_')[0])
    must(Number.isSafeInteger(number) && number > 0 && !numbers.has(number), 'D1 migration IDs inconsistent')
    numbers.add(number)
    must(git('show', `${sha}:web/migrations/${name}`).trim(), `D1 canonical migration empty: ${name}`)
    return name
  }).sort()
  must(names.length > 0, 'D1 canonical migration inventory missing')
  return { ...trusted, names }
}
async function readD1Migrations(account, database, token, fetcher = fetch) {
  must(token, 'D1 readiness unavailable: existing read credential required with D1 Read permission')
  try {
    // Wrangler's authoritative ledger, without its CREATE TABLE initialization.
    const response = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${database}/query`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql: 'SELECT id, name FROM "d1_migrations" ORDER BY id' }),
      redirect: 'error', signal: AbortSignal.timeout(20000)
    })
    must(response.ok, 'D1 read rejected')
    const data = await response.json()
    must(data.success === true && Array.isArray(data.errors) && data.errors.length === 0 &&
      Array.isArray(data.result) && data.result.length === 1, 'D1 read envelope invalid')
    const result = data.result[0]
    must(result.success === true && Array.isArray(result.results) && result.meta?.rows_written === 0 &&
      result.meta?.changed_db === false, 'D1 read result unverifiable')
    return result.results
  } catch {
    // API/transport errors can contain account IDs, SQL or credentials. Never echo them.
    throw new Error('D1 readiness lookup unavailable/unverifiable; verify existing D1 Read access and migration ledger, then rerun')
  }
}
async function d1Readiness(root, p, e, project, reader = readD1Migrations, git = gitAt(root)) {
  const canonical = migrationCheckpoint(root, p.sha, p.controllerSha, git)
  must(/^[0-9a-f]{32}$/.test(e.CF_ACCOUNT_ID || ''), 'D1 account configuration missing/invalid')
  must(project?.deployment_configs?.production?.d1_databases?.DB?.id === canonical.id,
    'D1 configured Pages PROD binding missing/inconsistent')
  let rows
  try { rows = await reader(e.CF_ACCOUNT_ID, canonical.id, e.CF_PAGES_READ_TOKEN) } catch {
    throw new Error(`D1 readiness HOLD: applied state unverifiable; required migrations: ${canonical.names.join(', ')}; verify existing D1 Read access and ledger, then rerun`)
  }
  must(Array.isArray(rows), 'D1 applied migration state invalid')
  const applied = new Set(); let previous = 0
  for (const row of rows) {
    must(Number.isSafeInteger(row?.id) && row.id > previous && typeof row.name === 'string' &&
      canonical.names.includes(row.name) && !applied.has(row.name), 'D1 applied migration state unknown/inconsistent')
    previous = row.id; applied.add(row.name)
  }
  const pending = canonical.names.filter(name => !applied.has(name))
  must(!pending.length, `D1 readiness HOLD: pending migrations: ${pending.join(', ')}; human remediation required, then rerun`)
  return { state: 'PASS', required: canonical.names, pending: [] }
}
function scopedRefs(refs, p) {
  return Object.fromEntries(['refs/heads/main', 'refs/heads/dev', ...[p.tag, p.prodTag, p.baseline].map(t => `refs/tags/${t}`)]
    .map(ref => [ref, refs[ref] || null]))
}
function snapshotContract(root, refs, p) {
  const git = gitAt(root)
  for (const [ref, object] of Object.entries(refs)) {
    if (ref === `refs/tags/${p.prodTag}`) must(!object, 'PROD tag collision; never overwrite')
    else {
      const local = ref.startsWith('refs/heads/') ? ref.replace('refs/heads/', 'refs/remotes/origin/') : ref
      must(object && git('rev-parse', local) === object, 'Scoped ref moved/deleted/stale')
    }
  }
}
function freshContract(p, e, refs, protection) {
  must(e.VALIDATED_SHA === p.sha && e.PLANNED_MAIN === p.mainSha && e.PLANNED_PROD === p.prodTag && e.PLANNED_REFS === JSON.stringify(refs) && e.PLANNED_PROTECTION === protection, 'Post-approval state differs from validated plan')
}
function remoteRefs(root) { return gitAt(root)('ls-remote', '--refs', 'origin').split('\n').filter(Boolean).map(line => line.split(/\s+/)).reduce((o, [sha, ref]) => ({ ...o, [ref]: sha }), {}) }
function classify(refs, p) {
  const main = refs['refs/heads/main'], tag = refs[`refs/tags/${p.prodTag}`]
  if (main === p.sha && !tag) return 'PROD_PROMOTED_BUT_UNVERIFIED'
  if (main === p.mainSha && !tag) return 'NOT_PROMOTED'
  return 'AMBIGUOUS_REFS_MANUAL_REVIEW'
}
function promote(root, p, runner = spawnSync, inspect = remoteRefs) {
  must(parseDevTag(p.tag).promotable, 'NON_PROMOTABLE: dev.0 baseline cannot be promoted')
  const before = inspect(root)
  must(before['refs/heads/main'] === p.mainSha && before['refs/heads/dev'] === p.sha && !before[`refs/tags/${p.prodTag}`], 'Refs stale before push')
  // pre-push receives server-advertised old SHA; git receive-pack CAS rejects a later race.
  const hooks = path.join(root, '.git', 'promotion-hooks'); mkdirSync(hooks, { recursive: true })
  writeFileSync(path.join(hooks, 'pre-push'), `#!/bin/sh\nsaw_main=0\nwhile read local_ref local_sha remote_ref remote_sha; do\ncase "$remote_ref" in\nrefs/heads/main) saw_main=1; [ "$remote_sha" = "${p.mainSha}" ] && [ "$local_sha" = "${p.sha}" ] || exit 1 ;;\n*) exit 1 ;;\nesac\ndone\n[ "$saw_main" = 1 ]\n`, { mode: 0o700 })
  const started = new Date().toISOString()
  const r = runner('git', ['-c', `core.hooksPath=${hooks}`, 'push', '--atomic', 'origin', `${p.sha}:refs/heads/main`], { cwd: root, encoding: 'utf8', stdio: 'pipe' })
  // Always inspect, including transport errors. Never retry, force or roll back.
  let state
  try { state = classify(inspect(root), p) } catch { state = 'AMBIGUOUS_REFS_MANUAL_REVIEW' }
  return { state, started, pushExit: r.status ?? null }
}
function runtimeProof(identity, sha, prodTag) {
  must(identity?.sha === sha && identity.version === prodTag.slice(1) && parseDevTag(identity.sourceTag).prodTag === prodTag && !HISTORICAL_TAG_EXCEPTIONS[identity.sourceTag], 'Deployed runtime release identity mismatch')
}
function emit(values) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(values).map(([k, v]) => `${k}=${v}\n`).join(''))
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, JSON.stringify(values) + '\n')
  console.log(JSON.stringify(values))
}
async function main(mode, e = process.env) {
  const root = process.cwd()
  if (mode === 'verify') {
    let last = { stage: 'deployment-contract', category: 'CONTRACT', detail: 'NO_SIGNAL' }
    for (let n = 0; n < 40; n++) {
      try {
        const { project, cf } = await externalGate(e, getJson, true)
        const d = project.canonical_deployment
        await verifyStage('deployment-contract', () => deploymentProof(project, d || {}, e.EXPECTED_SHA, e.PROMOTION_STARTED))
        const exact = await verifyStage('cloudflare-deployment', () => getJson(`${cf}/deployments/${encodeURIComponent(d.id)}`, e.CF_PAGES_READ_TOKEN, true))
        const proof = await verifyStage('deployment-contract', () => deploymentProof(project, exact, e.EXPECTED_SHA, e.PROMOTION_STARTED))
        await verifyStage('runtime-release', () => must(/^https:\/\/[0-9a-f]{8}\.gtar-web\.pages\.dev$/.test(exact.url || ''), 'Noncanonical immutable deployment URL'))
        const runtimeResponse = await verifyStage('runtime-release', async () => {
          const response = await fetch(`${exact.url}/release.json`, { redirect: 'manual', signal: AbortSignal.timeout(20000) })
          if (!response.ok) {
            const error = new Error('Runtime HTTP failure')
            if (response.status >= 300 && response.status < 400) error.redirectBlocked = true
            else error.httpStatus = response.status
            throw error
          }
          return response
        })
        const identity = await verifyStage('runtime-release', () => runtimeResponse.json())
        await verifyStage('runtime-identity', () => runtimeProof(identity, e.EXPECTED_SHA, e.PROD_TAG))
        await verifyStage('git-refs', () => {
          const refs = remoteRefs(root)
          must(refs['refs/heads/main'] === e.EXPECTED_SHA && !refs[`refs/tags/${e.PROD_TAG}`], 'Production refs changed during verification')
        })
        emit({ state: 'VERIFIED_PROD', ...proof }); return
      } catch (error) {
        last = classifyVerificationFailure(error.verificationStage, error)
        // Bounded, sanitized progress: no raw exceptions, URLs, headers or tokens.
        if (n === 0 || (n + 1) % 10 === 0) console.log(JSON.stringify({ verification_attempt: n + 1, ...last }))
      }
      if (n < 39) await new Promise(r => setTimeout(r, 15000))
    }
    emit({ state: 'PROD_PROMOTED_BUT_UNVERIFIED', attempts: 40, ...last }); throw new Error(`Verification failed: ${last.stage}/${last.category}/${last.detail}`)
  }
  // Reject a baseline before refresh can mutate local release refs.
  must(parseDevTag(e.DEV_TAG).promotable, 'NON_PROMOTABLE: dev.0 baseline cannot be promoted')
  refresh(root)
  const p = plan(root, e.DEV_TAG, e.EXPECTED_SHA, e.CONTROLLER_REF, e.CONTROLLER_SHA)
  const refs = scopedRefs(remoteRefs(root), p)
  snapshotContract(root, refs, p)
  const external = await externalGate(e)
  const d1 = await d1Readiness(root, p, e, external.project)
  if (mode === 'plan') { emit({ ready: true, d1: JSON.stringify(d1), sha: p.sha, prod_tag: p.prodTag, main_sha: p.mainSha, next_dev_tag: p.nextDevTag, protection: external.protection, refs: JSON.stringify(refs) }); return }
  must(mode === 'promote', 'Unknown controller command')
  freshContract(p, e, refs, external.protection)
  // Re-read refs after external protection/project reads, immediately before mutation.
  must(JSON.stringify(scopedRefs(remoteRefs(root), p)) === JSON.stringify(refs), 'Remote refs changed during fresh gate')
  emit({ state: 'AMBIGUOUS_REFS_MANUAL_REVIEW', started: new Date().toISOString() })
  const result = promote(root, p)
  emit(result)
  must(result.state === 'PROD_PROMOTED_BUT_UNVERIFIED', result.state)
}
if (require.main === module) main(process.argv[2]).catch(error => { emit({ error: error.message }); process.exitCode = 1 })
module.exports = { plan, abandonedBaseline, legacyReconciliation, runtimeContract, approvalContract, projectContract, deploymentProof, classify, promote, externalGate, runtimeProof, scopedRefs, snapshotContract, refresh, freshContract, migrationCheckpoint, readD1Migrations, d1Readiness, main, classifyVerificationFailure }
