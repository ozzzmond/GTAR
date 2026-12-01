// #657: one-shot startup auto update. Reuses utils/pwaUpdate.ts.
const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(
  fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, filename)
const mod = require('../src/utils/pwaUpdate.ts')
const { runStartupAutoUpdate, checkForUpdates, resetStartupUpdateForTests } = mod

const sleep = ms => new Promise(r => setTimeout(r, ms))
function worker(state) {
  const listeners = new Set()
  return { state, addEventListener: (_t, l) => listeners.add(l), removeEventListener: (_t, l) => listeners.delete(l), become(n) { this.state = n; for (const l of [...listeners]) l() } }
}
function setup({ update, incoming = null, unsafe = () => false, online = true, reloadedByUpdate } = {}) {
  const calls = { update: 0, reload: 0, mark: 0, warn: 0 }
  const registration = {
    installing: null, waiting: null,
    async update() { calls.update++; await (update ? update() : undefined); this.installing = incoming },
  }
  const deps = {
    registration, online, detectionTimeoutMs: 30, activationTimeoutMs: 40, pollMs: 5,
    isUnsafe: unsafe, reloadedByUpdate,
    reload: () => { calls.reload++ }, markReload: () => { calls.mark++ }, warn: () => { calls.warn++ },
  }
  return { calls, deps, registration }
}
beforeEach(() => resetStartupUpdateForTests())

test('ONLINE_LATEST: one automatic check, no reload', async () => {
  const { calls, deps } = setup()
  assert.equal(await runStartupAutoUpdate(deps), 'current')
  assert.deepEqual([calls.update, calls.reload], [1, 0])
})

test('ONLINE_UPDATE: installed and safe reloads exactly once', async () => {
  const w = worker('installing')
  const { calls, deps } = setup({ incoming: w })
  const run = runStartupAutoUpdate(deps)
  await sleep(5); w.become('installed'); w.become('activated')
  assert.equal(await run, 'reloading')
  assert.deepEqual([calls.update, calls.reload, calls.mark], [1, 1, 1])
})

test('COMPONENT_REMOUNT / RECONNECT / LONG_RUNNING_SESSION: a second call never checks again', async () => {
  const { calls, deps } = setup()
  await runStartupAutoUpdate(deps)
  assert.equal(await runStartupAutoUpdate(deps), 'skipped')
  await sleep(60)
  assert.equal(calls.update, 1)
})

test('OFFLINE_LAUNCH: consumes the attempt, no network, no retry', async () => {
  const off = setup({ online: false })
  assert.equal(await runStartupAutoUpdate(off.deps), 'offline')
  const on = setup()
  assert.equal(await runStartupAutoUpdate(on.deps), 'skipped')
  assert.deepEqual([off.calls.update, on.calls.update], [0, 0])
})

test('SLOW_NETWORK + LATE_COMPLETION: timeout is non-blocking, late result never reloads', async () => {
  const w = worker('installed')
  let release
  const { calls, deps, registration } = setup({ incoming: w, update: () => new Promise(r => { release = r }) })
  assert.equal(await runStartupAutoUpdate(deps), 'timeout')
  release(); await sleep(50)
  assert.deepEqual([calls.update, calls.reload], [1, 0])
  assert.ok(registration.installing, 'native update was not cancelled')
})

test('CONCURRENT_CHECK: manual check during an in-flight startup update joins it', async () => {
  let release
  const { calls, deps, registration } = setup({ update: () => new Promise(r => { release = r }) })
  deps.detectionTimeoutMs = 500
  const auto = runStartupAutoUpdate(deps)
  const manual = checkForUpdates({ online: true, runningVersion: '0.0.0-unversioned', serviceWorker: { getRegistration: async () => registration }, stageActive: () => false, reload: () => {} })
  await sleep(10); release()
  await Promise.all([auto, manual])
  assert.equal(calls.update, 1)
})

test('INTERRUPTED_DOWNLOAD / failed update: no reload, warning logged, never throws', async () => {
  const w = worker('installing')
  const a = setup({ incoming: w })
  const run = runStartupAutoUpdate(a.deps)
  await sleep(5); w.become('redundant')
  assert.equal(await run, 'failed')
  resetStartupUpdateForTests()
  const b = setup({ update: async () => { throw new TypeError('redirect') } })
  assert.equal(await runStartupAutoUpdate(b.deps), 'failed')
  assert.deepEqual([a.calls.reload, b.calls.reload, b.calls.warn], [0, 0, 1])
})

test('AUTH_REDIRECT / CAPTIVE_PORTAL: rejected update fails quietly, no retry', async () => {
  const { calls, deps } = setup({ update: async () => { throw new TypeError('Failed to update a ServiceWorker') } })
  assert.equal(await runStartupAutoUpdate(deps), 'failed')
  await sleep(40)
  assert.deepEqual([calls.update, calls.reload], [1, 0])
})

test('UNSAVED_EDITS / PRESENTER_ACTIVE: reload deferred with local polling only, then exactly once', async () => {
  let unsafe = true
  const { calls, deps } = setup({ incoming: worker('activated'), unsafe: () => unsafe })
  assert.equal(await runStartupAutoUpdate(deps), 'deferred')
  await sleep(30)
  assert.deepEqual([calls.reload, calls.update], [0, 1])
  unsafe = false
  await sleep(30)
  assert.deepEqual([calls.reload, calls.update], [1, 1])
})

test('MULTIPLE_CLIENTS / loop guard: a launch started by an update reload does not check or reload', async () => {
  const { calls, deps } = setup({ incoming: worker('activated'), reloadedByUpdate: () => true })
  assert.equal(await runStartupAutoUpdate(deps), 'skipped')
  assert.deepEqual([calls.update, calls.reload], [0, 0])
})

test('download slower than the activation limit stays on the current build', async () => {
  const { calls, deps } = setup({ incoming: worker('installing') })
  assert.equal(await runStartupAutoUpdate(deps), 'next-launch')
  assert.equal(calls.reload, 0)
})

test('hasUnsavedWork reflects a beforeunload guard', () => {
  const listeners = []
  global.window = { dispatchEvent: e => { listeners.forEach(l => l(e)); return !e.defaultPrevented } }
  assert.equal(mod.hasUnsavedWork(), false)
  listeners.push(e => e.preventDefault())
  assert.equal(mod.hasUnsavedWork(), true)
  delete global.window
})

test('wiring: hourly interval removed; one startup attempt from registration; no other triggers', () => {
  const main = fs.readFileSync(path.join(__dirname, '../src/main.tsx'), 'utf8')
  assert.equal(/setInterval|60 \* 60 \* 1000|registration\.update/.test(main), false)
  assert.equal((main.match(/runStartupAutoUpdate\(/g) || []).length, 1)
  assert.equal(/visibilitychange|addEventListener\(\s*['"]online/.test(fs.readFileSync(path.join(__dirname, '../src/utils/pwaUpdate.ts'), 'utf8')), false)
})

// #674 / #658 review: the worker may install and activate while registration.update() is pending.
function racingSetup({ before, during }) {
  const calls = { update: 0, reload: 0, mark: 0, warn: 0 }
  const registration = {
    installing: before.installing ?? null, waiting: before.waiting ?? null, active: before.active ?? null,
    async update() { calls.update++; await sleep(5); Object.assign(this, { installing: null, waiting: null }, during) },
  }
  const deps = {
    registration, online: true, detectionTimeoutMs: 100, activationTimeoutMs: 40, pollMs: 5,
    isUnsafe: () => false, reload: () => { calls.reload++ }, markReload: () => { calls.mark++ }, warn: () => { calls.warn++ },
  }
  return { calls, deps }
}

test('#674 RACE: new worker installs and activates entirely inside update(): reloads once', async () => {
  const oldActive = worker('activated')
  const { calls, deps } = racingSetup({ before: { active: oldActive }, during: { active: worker('activated') } })
  assert.equal(await runStartupAutoUpdate(deps), 'reloading')
  assert.deepEqual([calls.update, calls.reload, calls.mark], [1, 1, 1])
})

test('#674 RACE: worker already installing at startup activates before update() settles: reloads once', async () => {
  const w = worker('installing')
  const { calls, deps } = racingSetup({ before: { installing: w, active: worker('activated') }, during: {} })
  setTimeout(() => { w.become('installed'); w.become('activated') }, 1)
  assert.equal(await runStartupAutoUpdate(deps), 'reloading')
  assert.equal(calls.reload, 1)
})

test('#674 RACE: no worker change during update() stays current, no reload', async () => {
  const active = worker('activated')
  const { calls, deps } = racingSetup({ before: { active }, during: { active } })
  assert.equal(await runStartupAutoUpdate(deps), 'current')
  assert.equal(calls.reload, 0)
})
