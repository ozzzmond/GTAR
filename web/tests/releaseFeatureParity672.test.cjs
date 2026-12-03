const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const { JSDOM } = require('jsdom')
const Gtar1Export = require('../scripts/gtar1-export.cjs')

const Module = require('node:module')
const resolve = Module._resolveFilename
Module._resolveFilename = function (request, parent, ...args) {
  try {
    return resolve.call(this, request, parent, ...args)
  } catch (err) {
    if (request.startsWith('.') && parent) {
      for (const ext of ['.ts', '.tsx', '/index.ts', '/index.tsx']) {
        const file = path.resolve(path.dirname(parent.filename), request + ext)
        if (fs.existsSync(file)) return file
      }
    }
    throw err
  }
}

for (const ext of ['.ts', '.tsx']) {
  require.extensions[ext] = (module, filename) => {
    const src = fs.readFileSync(filename, 'utf8').replaceAll('import.meta.env', '({DEV:false})')
    module._compile(
      ts.transpileModule(src, {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
          esModuleInterop: true,
        },
      }).outputText,
      filename
    )
  }
}

async function resolveViteDefines(envVars, mode) {
  const saved = {}
  for (const key of ['CF_PAGES', 'CF_PAGES_BRANCH', 'CF_PAGES_COMMIT_SHA', 'VITE_APP_ENV', 'VITE_STAGE_CAST2', 'GTAR_BUILD_MODE']) {
    saved[key] = process.env[key]
    if (key in envVars) process.env[key] = envVars[key]
    else delete process.env[key]
  }
  try {
    const configMod = await import('../vite.config.ts')
    const cfgFn = configMod.default
    const result = typeof cfgFn === 'function' ? await cfgFn({ mode, command: 'build' }) : cfgFn
    return result.define
  } finally {
    for (const [key, val] of Object.entries(saved)) {
      if (val === undefined) delete process.env[key]
      else process.env[key] = val
    }
  }
}

test('GH672/GH694 feature gates: Auto Follow and Stage Cast 2.0 enabled in DEV, Preview, and PROD', async () => {
  const devDefines = await resolveViteDefines({ CF_PAGES: '1', CF_PAGES_BRANCH: 'dev', VITE_APP_ENV: 'debug' }, 'debug')
  assert.equal(devDefines.__GTAR_SETLIST_AUTO_FOLLOW_DEV__, 'true')
  assert.equal(devDefines.__GTAR_STAGE_CAST2_ENABLED__, 'true')

  const previewDefines = await resolveViteDefines({ CF_PAGES: '1', CF_PAGES_BRANCH: 'feat/test', CF_PAGES_COMMIT_SHA: 'a'.repeat(40) }, 'production')
  assert.equal(previewDefines.__GTAR_SETLIST_AUTO_FOLLOW_DEV__, 'true')
  assert.equal(previewDefines.__GTAR_STAGE_CAST2_ENABLED__, 'true')

  const prodDefines = await resolveViteDefines({}, 'production')
  assert.equal(prodDefines.__GTAR_SETLIST_AUTO_FOLLOW_DEV__, 'true')
  assert.equal(prodDefines.__GTAR_STAGE_CAST2_ENABLED__, 'true')

  const disabledDefines = await resolveViteDefines({ VITE_STAGE_CAST2: 'false' }, 'production')
  assert.equal(disabledDefines.__GTAR_STAGE_CAST2_ENABLED__, 'false')

  const viteSource = fs.readFileSync(path.resolve(__dirname, '../vite.config.ts'), 'utf8')
  assert.ok(viteSource.includes('__GTAR_SETLIST_AUTO_FOLLOW_DEV__: JSON.stringify(true)'))
  assert.ok(viteSource.includes('const isProd = process.env.CF_PAGES_BRANCH === \'main\' || Boolean(releaseIdentity)'))
  assert.ok(viteSource.includes('const isStageCast2Enabled ='))
  assert.ok(viteSource.includes('__GTAR_STAGE_CAST2_ENABLED__: JSON.stringify(isStageCast2Enabled)'))

  globalThis.__GTAR_SETLIST_AUTO_FOLLOW_DEV__ = true
  try {
    const modPath = require.resolve('../src/utils/setlistAutoFollowDev.ts')
    delete require.cache[modPath]
    const { setlistAutoFollowDev } = require(modPath)
    assert.equal(setlistAutoFollowDev, true)
  } finally {
    delete globalThis.__GTAR_SETLIST_AUTO_FOLLOW_DEV__
  }
})

test('GH672/GH694 GTAR1 export parity: patched GTAR1 vite.config.ts enables Stage Cast 2.0 in Production and disables in Demo', () => {
  const viteSource = fs.readFileSync(path.resolve(__dirname, '../vite.config.ts'), 'utf8')
  const patched = Gtar1Export.patchViteDemoFlag(
    Gtar1Export.patchBranding('web/vite.config.ts', Gtar1Export.patchViteConfig(viteSource))
  )
  assert.ok(patched.includes('__GTAR_SETLIST_AUTO_FOLLOW_DEV__: JSON.stringify(true)'))
  assert.ok(patched.includes('!gtar1IsDemo'))
  assert.ok(patched.includes('const isProd = process.env.CF_PAGES_BRANCH === \'main\' || Boolean(releaseIdentity)'))
})

test('GH672 fullscreen: BandSyncRemoteView avoids redundant requestFullscreen in standalone PWA while preserving overlay and browser toggle', async () => {
  const React = require('react')
  const { act } = React
  const { createRoot } = require('react-dom/client')
  const { BandSyncRemoteView } = require('../src/components/BandSyncRemoteView.tsx')

  const runCase = async (standalone) => {
    const dom = new JSDOM('<div id="root"></div>', { url: 'https://gtar1.pages.dev/' })
    const restore = []
    let fsRequests = 0
    let fsExits = 0
    let fsEl = null
    dom.window.matchMedia = (q) => ({
      matches: standalone && q === '(display-mode: standalone)',
      addEventListener() {},
      removeEventListener() {},
    })
    dom.window.document.documentElement.requestFullscreen = () => {
      fsRequests++
      fsEl = dom.window.document.documentElement
      return Promise.resolve()
    }
    dom.window.document.exitFullscreen = () => {
      fsExits++
      fsEl = null
      return Promise.resolve()
    }
    dom.window.HTMLElement.prototype.scrollTo = () => {}
    Object.defineProperty(dom.window.document, 'fullscreenElement', { configurable: true, get: () => fsEl })
    for (const [k, v] of Object.entries({
      window: dom.window,
      document: dom.window.document,
      navigator: dom.window.navigator,
      HTMLElement: dom.window.HTMLElement,
      IS_REACT_ACT_ENVIRONMENT: true,
    })) {
      const d = Object.getOwnPropertyDescriptor(globalThis, k)
      Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: v })
      restore.push(() => (d ? Object.defineProperty(globalThis, k, d) : delete globalThis[k]))
    }

    const view = {
      leaderOnline: true,
      revoked: false,
      sequence: 1,
      state: null,
      content: null,
    }
    const root = createRoot(dom.window.document.getElementById('root'))
    try {
      await act(async () => { root.render(React.createElement(BandSyncRemoteView, { view })) })
      const btn = () => dom.window.document.querySelector('button[aria-label="Full screen"], button[aria-label="Exit full screen"]')
      assert.ok(btn())
      await act(async () => { btn().click() })
      const section = dom.window.document.querySelector('section[aria-label="Band Sync read-only view"]')
      assert.equal(section.dataset.immersive, 'true')
      if (standalone) {
        assert.equal(fsRequests, 0, 'Standalone PWA must not trigger native requestFullscreen toast')
      } else {
        assert.equal(fsRequests, 1, 'Browser tab manual toggle requests native fullscreen')
      }
      await act(async () => { btn().click() })
      assert.equal(section.dataset.immersive, 'false')
      if (!standalone) assert.equal(fsExits, 1)
    } finally {
      await act(async () => { root.unmount() })
      dom.window.close()
      restore.reverse().forEach((fn) => fn())
    }
  }

  await runCase(true)
  await runCase(false)
})
