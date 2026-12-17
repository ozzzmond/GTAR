const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const scripts = path.resolve(__dirname, '../docs/release/v3.4')
const files = fs.readdirSync(scripts).filter((file) => /^0[1-8].*\.ps1$/.test(file)).sort()
const sha = 'a'.repeat(40)
const controllerSha = 'b'.repeat(40)
const tagObject = 'c'.repeat(40)
const skip = process.platform === 'win32' || !!spawnSync('pwsh', ['-Version']).error

// Only fixture executables are on PATH. Even an unexpected push cannot reach a repository.
function fallback(t, failure, index = 0) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gtar-fallback-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const pwsh = spawnSync('which', ['pwsh'], { encoding: 'utf8' }).stdout.trim()
  const controller = path.join(dir, '.github/deployment.cjs')
  fs.mkdirSync(path.dirname(controller))
  if (failure !== 'missing') fs.writeFileSync(controller, '')
  const script = path.join(dir, files[index])
  fs.writeFileSync(script, fs.readFileSync(path.join(scripts, files[index]), 'utf8')
    .replace('<verified dry-run ID>', '171').replace('<full reviewed current main controller SHA>', controllerSha).replace('1.2.X', '1.2.19')
    .replace('v1.0.X', 'v1.0.19').replace(/<(?:recorded|approved)[^>]+>/g, sha)
    .replace('v1.1.X-dev.1', 'v1.1.18-dev.1').replace('<full 40-char dev SHA>', sha))
  for (const file of fs.readdirSync(scripts).filter((f) => !/^\d/.test(f) && f.endsWith('.ps1')))
    fs.copyFileSync(path.join(scripts, file), path.join(dir, file))
  const receipt = {
    databaseId: 171, conclusion: 'success', event: 'workflow_dispatch', headBranch: 'main',
    headSha: controllerSha, workflowName: 'GTAR Web PWA PROD Promotion', createdAt: new Date().toISOString(),
    jobs: [{ name: 'plan', conclusion: 'success', databaseId: 172 },
      ...['validate', 'promote', 'verify'].map((name) => ({ name, conclusion: 'skipped' }))],
  }
  const plannedTag = failure === 'wrong-tag' ? 'v1.1.17-dev.2' : 'v1.1.18-dev.1'
  const plannedSha = failure === 'wrong-sha' ? 'd'.repeat(40) : sha
  const plan = JSON.stringify({
    ready: true, d1: '{}', sha: plannedSha, prod_tag: 'v1.2.19', main_sha: controllerSha,
    refs: JSON.stringify({
      'refs/heads/main': controllerSha, 'refs/heads/dev': plannedSha,
      ['refs/tags/' + plannedTag]: failure === 'wrong-object' ? 'e'.repeat(40) : tagObject,
      'refs/tags/v1.2.19': null, 'refs/tags/v1.2.18': 'f'.repeat(40),
    }),
  })
  for (const cmd of ['git', 'gh', 'node']) {
    fs.writeFileSync(path.join(dir, cmd), `#!/bin/sh
echo "${cmd} $*" >> "$GTAR_REPO_PATH/calls"
case "${cmd} $*" in
  "gh api user"*) echo ozzzmond ;;
  "gh run view 171 "*) echo '${JSON.stringify(receipt)}' ;;
  "gh api repos/ozzzmond/GTAR/actions/jobs/172/logs")
    if [ "$FAIL" = missing-plan ]; then exit 0; fi
    echo '2026-12-17T10:01:01.1234567Z ${plan}'
    if [ "$FAIL" = ambiguous ]; then echo '2026-12-17T10:01:02.1234567Z ${plan}'; fi ;;
  "gh api --method POST "*)
    read -r body
    echo "$body" >> "$GTAR_REPO_PATH/calls"
    echo '{"workflow_run_id":173,"html_url":"run173"}' ;;
  "gh run view 173 "*) echo '{"headSha":"${controllerSha}"}' ;;
  *"remote get-url origin"*) echo https://github.com/ozzzmond/GTAR.git ;;
  *"rev-parse --show-toplevel"*) echo "$GTAR_REPO_PATH" ;;
  *"rev-parse"*"HEAD^{tree}"*) echo ${sha}; exit 23 ;;
  *"rev-parse"*" HEAD^{commit}"*) if [ "$FAIL" = stale ]; then echo old; else echo ${sha}; fi ;;
  *"rev-parse"*) echo ${sha} ;;
  *"hash-object"*) if [ "$FAIL" = dirty ]; then echo modified; else echo ${sha}; fi ;;
  *"ls-remote"*"refs/heads/main refs/heads/dev"*)
    echo "${controllerSha} refs/heads/main"
    if [ -f "$GTAR_REPO_PATH/retagged" ]; then
      echo "${'e'.repeat(40)} refs/tags/v1.1.18-dev.1"
    else
      echo "${tagObject} refs/tags/v1.1.18-dev.1"
    fi
    echo "${sha} refs/heads/dev"
    echo "${sha} refs/tags/v1.1.18-dev.1^{}" ;;
  *"ls-remote"*"refs/heads/dev"*)
    echo ${sha}
    if [ "$FAIL" = native ]; then exit 17; fi ;;
  *"ls-remote"*"^{}"*) echo ${sha} ;;
  *"show "*"package.json"*) echo '{"version":"1.1.18-dev.1"}' ;;
  "node "*)
    if [ "$FAIL" = guard ]; then exit 19; fi
    if [ "$FAIL" = retag ]; then : > "$GTAR_REPO_PATH/retagged"; fi
    if [ "$FAIL" != silent ]; then echo "GATE_OK $5 $3 $4"; fi ;;
esac
exit 0
`, { mode: 0o755 })
  }
  const result = spawnSync(pwsh, ['-NoProfile', '-NonInteractive', '-File', script], {
    encoding: 'utf8', cwd: dir, env: { ...process.env, PATH: dir, GTAR_REPO_PATH: dir, GTAR1_REPO_PATH: dir, FAIL: failure },
  })
  const calls = path.join(dir, 'calls')
  return { ...result, calls: fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8') : '' }
}
test('A2 rejects a missing, modified or stale controller before invoking Node', { skip }, (t) => {
  for (const failure of ['missing', 'dirty', 'stale']) {
    const r = fallback(t, failure)
    assert.equal(r.status, 1, failure + r.stderr)
    assert.match(r.stderr, /controller|stale/i)
    assert.doesNotMatch(r.calls, /^node | tag -a | push /m)
  }
})
test('A2 stops after native failure even with valid stdout, or after a failed guard', { skip }, (t) => {
  for (const failure of ['native', 'guard']) {
    const r = fallback(t, failure)
    assert.equal(r.status, 1, failure + r.stderr)
    assert.match(r.stderr, failure === 'native' ? /17/ : /19/)
    assert.doesNotMatch(r.calls, / tag -a | push /)
    assert.doesNotMatch(r.stdout, /DONE/)
  }
})
test('A2 valid fixture gates before tagging, pushes once and reads back', { skip }, (t) => {
  const r = fallback(t, '')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.calls, /node .*deployment.cjs gate .* fallback-tag[\s\S]* tag -a [\s\S]* push [\s\S]*ls-remote .*\^\{\}/)
  assert.equal(r.calls.match(/ push /g).length, 1)
  assert.match(r.stdout, /DONE/)
})
test('zero exit without affirmative guard evidence cannot tag or dispatch', { skip }, (t) => {
  for (const index of [0, 1]) {
    const r = fallback(t, 'silent', index)
    assert.equal(r.status, 1, r.stderr)
    assert.match(r.stderr, /gate evidence/i)
    assert.match(r.calls, /node .*deployment.cjs gate/)
    assert.doesNotMatch(r.calls, / tag -a | push |--method POST/)
  }
})
test('all numbered files parse, stop on errors and gate release writes', () => {
  assert.equal(files.length, 8)
  for (const [index, file] of files.entries()) {
    const script = fs.readFileSync(path.join(scripts, file), 'utf8')
    assert.match(script, /\$ErrorActionPreference = 'Stop'/)
    assert.match(script, /\$PSNativeCommandUseErrorActionPreference = \$true/)
    assert.match(script, /if \(-not \$PSCommandPath\)/)
    if (index === 7) continue // C3 only synchronizes the local checkout.
    const gate = script.lastIndexOf('Invoke-ReleaseGate')
    const write = script.search(/ push (?:--atomic |\$)|gh api --method POST/)
    assert(gate >= 0 && write > gate, file)
  }
  if (!skip) {
    const parse = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', `
      Get-ChildItem *.ps1 | ForEach-Object {
        $errors = $null
        [void][System.Management.Automation.Language.Parser]::ParseFile($_.FullName, [ref]$null, [ref]$errors)
        if ($errors) { throw $errors }
      }`], { cwd: scripts, encoding: 'utf8' })
    assert.equal(parse.status, 0, parse.stderr)
  }
})
test('07 stops on a failed tree read even when Git outputs the exact reviewed SHA', { skip }, (t) => {
  const r = fallback(t, 'tree', 6)
  assert.equal(r.status, 1)
  assert.match(r.stderr, /23/)
  assert.match(r.calls, /rev-parse HEAD\^\{tree\}/)
  assert.doesNotMatch(r.calls, /rev-parse HEAD\^\n|ls-remote| push /)
})
test('A4 accepts one successful plan for the exact candidate, annotated tag and controller', { skip }, (t) => {
  const r = fallback(t, '', 2)
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.calls.match(/--method POST/g)?.length, 1)
  const request = JSON.parse(r.calls.split('\n').find((line) => line.startsWith('{')))
  assert.deepEqual(request, { ref: 'main', inputs: { dev_tag: 'v1.1.18-dev.1', expected_sha: sha, dry_run: 'false' } })
})
for (const failure of ['wrong-sha', 'wrong-tag', 'wrong-object', 'missing-plan', 'ambiguous']) {
  test('A4 rejects ' + failure + ' dry-run evidence before readiness or dispatch', { skip }, (t) => {
    const r = fallback(t, failure, 2)
    assert.equal(r.status, 1, failure + r.stderr)
    assert.match(r.stderr, /dry-run plan/i)
    assert.doesNotMatch(r.calls, /^node |--method POST/m)
  })
}
test('A4 refuses to dispatch if the annotated tag changes during readiness but still peels to the candidate', { skip }, (t) => {
  const r = fallback(t, 'retag', 2)
  assert.equal(r.status, 1, r.stderr)
  assert.match(r.calls, /node .*deployment.cjs gate .* promote/)
  assert.match(r.stderr, /Refs changed/)
  assert.doesNotMatch(r.calls, /--method POST/)
})
