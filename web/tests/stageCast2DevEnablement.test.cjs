const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const { build } = require('esbuild')
const Module = require('node:module')

require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename)

const { createStageCast2Worker } = require('../workers/stageCast2Worker.ts')
const { onRequest: cast2ApiHandler } = require('../functions/cast2-api/[[path]].ts')
const { onRequest: middlewareHandler } = require('../functions/_middleware.ts')

test('DEV enablement: Stage Cast 2 Worker accepts /cast2-api path prefix and matches configured DEV origin', async () => {
  let hubCalled = false
  const fakeHub = {
    idFromName: () => 'fake-id',
    get: () => ({
      fetch: async (req) => {
        hubCalled = true
        assert.equal(req.url, 'https://cast2.internal/create')
        return Response.json({ ref: 'a'.repeat(64), pin: '123456', receiverCredential: 'b'.repeat(64), expiresAt: 1000, pairingExpiresAt: 500 })
      },
    }),
  }

  const env = {
    CAST2_MODE: 'reviewed-v1',
    CAST2_ORIGIN: 'https://dev.gtar-web.pages.dev',
    CAST2_HUB: fakeHub,
  }

  const worker = createStageCast2Worker()

  // 1. Valid request to /cast2-api/create with matching Origin and CF-Connecting-IP
  const validReq = new Request('https://dev.gtar-web.pages.dev/cast2-api/create', {
    method: 'POST',
    headers: {
      Origin: 'https://dev.gtar-web.pages.dev',
      'CF-Connecting-IP': '203.0.113.1',
    },
    body: JSON.stringify({}),
  })
  const res = await worker.fetch(validReq, env)
  assert.equal(res.status, 200)
  assert.equal(hubCalled, true)

  // 2. Direct request to /create also works
  hubCalled = false
  const directReq = new Request('https://dev.gtar-web.pages.dev/create', {
    method: 'POST',
    headers: {
      Origin: 'https://dev.gtar-web.pages.dev',
      'CF-Connecting-IP': '203.0.113.1',
    },
    body: JSON.stringify({}),
  })
  const directRes = await worker.fetch(directReq, env)
  assert.equal(directRes.status, 200)
  assert.equal(hubCalled, true)

  // 3. Spoofed or untrusted origin is strictly denied
  const spoofedReq = new Request('https://dev.gtar-web.pages.dev/cast2-api/create', {
    method: 'POST',
    headers: {
      Origin: 'https://evil.attacker.invalid',
      'CF-Connecting-IP': '203.0.113.1',
    },
    body: JSON.stringify({}),
  })
  const spoofedRes = await worker.fetch(spoofedReq, env)
  assert.equal(spoofedRes.status, 403)
  assert.deepEqual(await spoofedRes.json(), { error: 'DENIED' })

  // 4. In PROD (missing CAST2_MODE / CAST2_HUB / CAST2_ORIGIN), strictly fails closed with 503 DISABLED
  const prodRes = await worker.fetch(validReq, { DB: {} })
  assert.equal(prodRes.status, 503)
  assert.deepEqual(await prodRes.json(), { error: 'DISABLED' })
})

test('DEV enablement: Pages Function cast2-api handles routing via Worker or Service Binding', async () => {
  let serviceBindingCalled = false
  const fakeServiceBinding = {
    fetch: async () => {
      serviceBindingCalled = true
      return Response.json({ ok: true, source: 'service-binding' })
    },
  }

  // With CAST2_WORKER service binding
  const resSb = await cast2ApiHandler({
    request: new Request('https://dev.gtar-web.pages.dev/cast2-api/status'),
    env: { CAST2_WORKER: fakeServiceBinding },
  })
  assert.equal(resSb.status, 200)
  assert.equal(serviceBindingCalled, true)

  // Without CAST2_MODE (e.g. in PROD), falls through to worker and returns 503 DISABLED
  const resDisabled = await cast2ApiHandler({
    request: new Request('https://dev.gtar-web.pages.dev/cast2-api/status'),
    env: {},
  })
  assert.equal(resDisabled.status, 503)
  assert.deepEqual(await resDisabled.json(), { error: 'DISABLED' })
})

test('DEV enablement: Pages Functions middleware preserves 101 WebSocket upgrade responses', async () => {
  // Standard response gets security headers applied
  const normalCtx = {
    request: new Request('https://dev.gtar-web.pages.dev/api/test'),
    next: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
  }
  const normalRes = await middlewareHandler(normalCtx)
  assert.equal(normalRes.status, 200)
  assert.equal(normalRes.headers.get('X-Content-Type-Options'), 'nosniff')

  // WebSocket 101 response is returned unmodified without attempting new Response({ status: 101 })
  const mockWsResponse = { status: 101, statusText: 'Switching Protocols', webSocket: {} }
  const wsCtx = {
    request: new Request('https://dev.gtar-web.pages.dev/cast2-api/socket', {
      headers: { Upgrade: 'websocket' },
    }),
    next: async () => mockWsResponse,
  }
  const returnedWsRes = await middlewareHandler(wsCtx)
  assert.equal(returnedWsRes, mockWsResponse)
  assert.equal(returnedWsRes.status, 101)
})

async function compileGate(define = {}) {
  const bundled = await build({
    stdin: {
      contents: `export { stageCast2Enabled, cast2LocalEnabled, cast2ReceiverRoute } from './src/utils/stageCast2Local';`,
      resolveDir: path.resolve(__dirname, '..'),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    define: {
      'import.meta.env.DEV': 'false',
      'import.meta.env.VITE_CAST2_LOCAL_REVIEW': '"false"',
      ...define,
    },
  })
  const compiled = new Module(path.join(__dirname, 'cast2-gate-memory.cjs'), module)
  compiled.filename = path.join(__dirname, 'cast2-gate-memory.cjs')
  compiled.paths = module.paths
  compiled._compile(bundled.outputFiles[0].text, compiled.filename)
  return compiled.exports
}

test('Feature gate respects __GTAR_STAGE_CAST2_ENABLED__ and forces disabled in GTAR1 Demo', async () => {
  // When __GTAR_STAGE_CAST2_ENABLED__ is false (disabled / Demo build)
  const disabledGate = await compileGate({ '__GTAR_STAGE_CAST2_ENABLED__': 'false', 'import.meta.env.VITE_GTAR1_DEMO': '""' })
  assert.equal(disabledGate.stageCast2Enabled, false)
  assert.equal(disabledGate.cast2LocalEnabled, false)

  // When __GTAR_STAGE_CAST2_ENABLED__ is true (DEV or PROD build)
  const enabledGate = await compileGate({ '__GTAR_STAGE_CAST2_ENABLED__': 'true', 'import.meta.env.VITE_GTAR1_DEMO': '""' })
  assert.equal(enabledGate.stageCast2Enabled, true)
  assert.equal(enabledGate.cast2LocalEnabled, true)

  // Runtime defense-in-depth: GTAR1 Demo forces disabled even if __GTAR_STAGE_CAST2_ENABLED__ were true
  const demoGate = await compileGate({ '__GTAR_STAGE_CAST2_ENABLED__': 'true', 'import.meta.env.VITE_GTAR1_DEMO': '"1"' })
  assert.equal(demoGate.stageCast2Enabled, false)
  assert.equal(demoGate.cast2LocalEnabled, false)
})

test('GH694 production parity: wrangler configurations bind GTAR PROD and GTAR1 Production isolated workers', () => {
  const pagesCfg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../wrangler.jsonc'), 'utf8'))
  const prodPages = pagesCfg.env.production
  assert.deepEqual(prodPages.durable_objects.bindings, [
    { name: 'CAST2_HUB', class_name: 'StageCast2Hub', script_name: 'gtar-stage-cast2-prod' },
  ])
  assert.equal(prodPages.vars.CAST2_MODE, 'reviewed-v1')
  assert.equal(prodPages.vars.CAST2_ORIGIN, 'https://gtar-web.pages.dev')

  // Root wrangler config stays unbound so unknown environments fail closed
  assert.equal(pagesCfg.durable_objects, undefined)
  assert.equal(pagesCfg.vars, undefined)

  const prodWorker = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../wrangler.stage-cast2-prod.jsonc'), 'utf8'))
  assert.equal(prodWorker.name, 'gtar-stage-cast2-prod')
  assert.equal(prodWorker.main, 'workers/stageCast2Worker.ts')
  assert.deepEqual(prodWorker.durable_objects.bindings, [{ name: 'CAST2_HUB', class_name: 'StageCast2Hub' }])
  assert.deepEqual(prodWorker.migrations, [{ tag: 'v1', new_sqlite_classes: ['StageCast2Hub'] }])
  assert.equal(prodWorker.d1_databases[0].database_name, 'gtar-db-prod')
  assert.equal(prodWorker.d1_databases[0].database_id, prodPages.d1_databases[0].database_id)
  assert.equal(prodWorker.vars.CAST2_MODE, 'reviewed-v1')
  assert.equal(prodWorker.vars.CAST2_ORIGIN, 'https://gtar-web.pages.dev')

  const gtar1Worker = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../wrangler.stage-cast2-gtar1-prod.jsonc'), 'utf8'))
  assert.equal(gtar1Worker.name, 'gtar1-stage-cast2-prod')
  assert.equal(gtar1Worker.main, 'workers/stageCast2Worker.ts')
  assert.deepEqual(gtar1Worker.durable_objects.bindings, [{ name: 'CAST2_HUB', class_name: 'StageCast2Hub' }])
  assert.deepEqual(gtar1Worker.migrations, [{ tag: 'v1', new_sqlite_classes: ['StageCast2Hub'] }])
  assert.equal(gtar1Worker.d1_databases, undefined)
  assert.equal(gtar1Worker.vars.CAST2_MODE, 'reviewed-v1')
  assert.equal(gtar1Worker.vars.CAST2_ORIGIN, 'https://gtar1.pages.dev')
})
